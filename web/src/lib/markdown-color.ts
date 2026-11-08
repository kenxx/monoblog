import type { Processor } from 'unified';
import type { VFile } from 'vfile';

interface InlineNode {
  type: string;
  value?: string;
  children?: InlineNode[];
  position?: { start: { offset?: number }; end: { offset?: number } };
}

export interface MarkdownColorNode extends InlineNode {
  type: 'color';
  color: string;
  children: InlineNode[];
  data: { hName: 'span'; hProperties: { style: string } };
}

const NAMED_COLORS = new Set([
  'red',
  'blue',
  'green',
  'black',
  'white',
  'yellow',
  'orange',
  'purple',
  'pink',
  'gray',
  'grey',
  'brown',
  'cyan',
  'magenta',
  'teal',
  'navy',
  'lime',
  'olive',
  'maroon',
  'silver',
  'aqua',
  'fuchsia',
  'transparent',
  'currentcolor',
  'darkred',
  'darkblue',
  'darkgreen',
  'gold',
  'indigo',
  'violet',
  'coral',
]);

/** 完整匹配单个颜色值；拒绝 url、var、分号、控制字符及其它 CSS 表达式。 */
export function normalizeColor(input: string): string | null {
  const color = input.trim().toLowerCase();
  if (NAMED_COLORS.has(color) || /^#(?:[\da-f]{3}|[\da-f]{4}|[\da-f]{6}|[\da-f]{8})$/.test(color)) {
    return color;
  }
  const rgb = /^(rgb|rgba)\(\s*([\d.]+%?)\s*,\s*([\d.]+%?)\s*,\s*([\d.]+%?)(?:\s*,\s*([\d.]+%?))?\s*\)$/.exec(color);
  if (!rgb || (rgb[1] === 'rgba') !== (rgb[5] !== undefined)) return null;
  const parts = rgb.slice(2).filter((part) => part !== undefined);
  if (parts.slice(0, 3).some((part) => part.endsWith('%')) && !parts.slice(0, 3).every((part) => part.endsWith('%')))
    return null;
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i];
    if (!/^\d+(?:\.\d+)?%?$/.test(part)) return null;
    const value = Number.parseFloat(part);
    const max = part.endsWith('%') ? 100 : i === 3 ? 1 : 255;
    if (!Number.isFinite(value) || value < 0 || value > max) return null;
  }
  return `${rgb[1]}(${parts.join(', ')})`;
}

type Token = { node: InlineNode; kind?: 'open' | 'close'; color?: string; original?: string };
const COLOR_TAG = /<color=([^<>\r\n]*)>|<\/color>/g;
const SOURCE_TAG = /(<|&(?:lt|LT|#0*60|#[xX]0*3[cC]);)(color=[^<>\r\n]*?|\/color)(>|&(?:gt|GT|#0*62|#[xX]0*3[eE]);)/g;
const PHRASING_PARENTS = new Set([
  'paragraph',
  'heading',
  'tableCell',
  'link',
  'linkReference',
  'strong',
  'emphasis',
  'delete',
  'highlight',
]);

function tokens(node: InlineNode, source: string, file: VFile): Token[] {
  if ((node.type !== 'text' && node.type !== 'html') || !node.value) return [{ node }];
  if (!/<color=|<\/color>/.test(node.value)) return [{ node }];
  // 普通作者 HTML 保持原样；只有独立关闭标记由颜色插件消费。
  if (node.type === 'html' && node.value !== '</color>') return [{ node }];
  const result: Token[] = [];
  let cursor = 0;
  const raw = source.slice(node.position?.start.offset, node.position?.end.offset);
  // 字符引用也会被 remark 解码成 '<'；按源文顺序匹配，不能把示例套到后面的真标签上。
  const rawTags = [...raw.matchAll(SOURCE_TAG)];
  for (const match of node.value.matchAll(COLOR_TAG)) {
    if (match.index > cursor) result.push({ node: { type: 'text', value: node.value.slice(cursor, match.index) } });
    const original = match[0];
    const rawTag = rawTags.shift();
    const rawIndex = rawTag?.index ?? -1;
    const preceding = rawIndex < 0 ? '' : (/\\*$/.exec(raw.slice(0, rawIndex))?.[0] ?? '');
    const literal = rawTag?.[0] === original && preceding.length % 2 === 0;
    const color = match[1] === undefined ? undefined : normalizeColor(match[1]);
    const nodeToken: Token = { node: { type: 'text', value: original }, original };
    if (literal && match[1] === undefined) nodeToken.kind = 'close';
    else if (literal && color) {
      nodeToken.kind = 'open';
      nodeToken.color = color;
    } else if (literal && match[1] !== undefined) file.message('不支持的文字颜色，已保留原始文字');
    result.push(nodeToken);
    cursor = match.index + original.length;
  }
  if (cursor < node.value.length) result.push({ node: { type: 'text', value: node.value.slice(cursor) } });
  return result;
}

function transform(node: InlineNode, source: string, file: VFile): void {
  if (!node.children || ['code', 'inlineCode', 'math', 'inlineMath'].includes(node.type)) return;
  for (const child of node.children) transform(child, source, file);
  if (!PHRASING_PARENTS.has(node.type)) return;
  const output: InlineNode[] = [];
  const stack: { color: string; opening: InlineNode; children: InlineNode[] }[] = [];
  const append = (child: InlineNode) => (stack.at(-1)?.children ?? output).push(child);
  for (const token of node.children.flatMap((child) => tokens(child, source, file))) {
    if (token.kind === 'open' && token.color) {
      stack.push({ color: token.color, opening: token.node, children: [] });
    } else if (token.kind === 'close' && stack.length) {
      const frame = stack.pop()!;
      const colorNode: MarkdownColorNode = {
        type: 'color',
        color: frame.color,
        children: frame.children,
        data: { hName: 'span', hProperties: { style: `color:${frame.color}` } },
      };
      append(colorNode);
    } else append(token.node);
  }
  // 未闭合的标记不悄悄更改后文的颜色，也不丢失内容。
  while (stack.length) {
    const frame = stack.pop()!;
    append(frame.opening);
    for (const child of frame.children) append(child);
  }
  node.children = output;
}

interface MarkdownState {
  containerPhrasing(node: InlineNode, info: unknown): string;
}

/** 与发布器、编辑器共用的 mdast 节点和 remark-stringify 序列化协议。 */
export function remarkColor(this: Processor) {
  const extensions = this.data('toMarkdownExtensions') ?? [];
  const extension = {
    handlers: {
      color(node: MarkdownColorNode, _parent: unknown, state: MarkdownState, info: unknown) {
        const color = normalizeColor(node.color);
        if (!color) throw new Error('不支持的文字颜色');
        return `<color=${color}>${state.containerPhrasing(node, info)}</color>`;
      },
    },
  };
  // 运行时扩展允许自定义节点；结构化接口避免编辑器额外依赖 mdast 工具包。
  this.data('toMarkdownExtensions', [...extensions, extension as (typeof extensions)[number]]);
  return (tree: InlineNode, file: VFile) => transform(tree, String(file), file);
}
