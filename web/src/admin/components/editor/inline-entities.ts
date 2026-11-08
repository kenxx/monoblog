import type { Mark, Node as EditorNode } from 'prosemirror-model';
import type { Transaction } from 'prosemirror-state';
import { unified } from 'unified';
import remarkParse from 'remark-parse';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import { normalizeColor } from '../../../lib/markdown-color';
import { remarkHighlight } from '../../../lib/markdown-highlight';
import { displayUrl, editorSchema as schema } from './schema';
import type { InlineInputRange } from './inline-convert';
import { unfinishedCodeRanges } from './inline-protection';

interface Ast {
  type: string;
  children?: Ast[];
  url?: string;
  title?: string | null;
  alt?: string | null;
  value?: string;
  position?: { start: { offset?: number }; end: { offset?: number } };
}
interface Entity {
  from: number;
  to: number;
  bodyFrom: number;
  bodyTo: number;
  mark?: Mark;
  node?: EditorNode;
}
type Range = InlineInputRange;
const PREFIX = 'x ';
const parser = unified().use(remarkParse).use(remarkGfm).use(remarkMath).use(remarkHighlight);

function parse(source: string): Ast {
  const input = PREFIX + source;
  return parser.runSync(parser.parse(input), input) as unknown as Ast;
}
function bounds(node: Ast): Range | null {
  const from = node.position?.start.offset,
    to = node.position?.end.offset;
  return from === undefined || to === undefined ? null : { from: from - PREFIX.length, to: to - PREFIX.length };
}
function visit(node: Ast, callback: (node: Ast) => boolean | void) {
  if (callback(node) !== false) node.children?.forEach((child) => visit(child, callback));
}
function escaped(source: string, offset: number): boolean {
  let count = 0;
  while (offset > 0 && source[--offset] === '\\') count++;
  return count % 2 === 1;
}
function overlap(a: Range, b: Range): boolean {
  return a.from < b.to && a.to > b.from;
}

function syntaxProtection(source: string, tree: Ast): Range[] {
  const protectedRanges: Range[] = [];
  visit(tree, (node) => {
    const range = bounds(node);
    if (!range) return;
    if (
      ['inlineCode', 'inlineMath', 'image', 'definition'].includes(node.type) ||
      (node.type === 'html' && source.slice(range.from, range.to) !== '</color>')
    ) {
      protectedRanges.push(range);
      return false;
    }
    if (node.type === 'link' || node.type === 'linkReference') {
      const first = node.children?.[0],
        last = node.children?.at(-1);
      const start = first && bounds(first),
        end = last && bounds(last);
      if (source[range.from] !== '[' || !start || !end) {
        protectedRanges.push(range);
        return false;
      }
      protectedRanges.push({ from: range.from, to: start.from }, { from: end.to, to: range.to });
    }
  });
  return protectedRanges;
}

function literalProtection(source: string, tree: Ast): { code: Range[]; math: Range[]; unfinishedMath: Range[] } {
  const code: Range[] = [],
    math: Range[] = [],
    unfinishedMath: Range[] = [];
  visit(tree, (node) => {
    const range = bounds(node);
    if (range && node.type === 'inlineCode') {
      code.push(range);
      return false;
    }
    if (range && node.type === 'inlineMath') {
      math.push(range);
      return false;
    }
  });
  const protectedRanges = syntaxProtection(source, tree);
  code.push(...unfinishedCodeRanges(source, protectedRanges));
  let mathStart: number | null = null;
  for (const match of source.matchAll(/\$+/g)) {
    const from = match.index,
      to = from + match[0].length;
    if (escaped(source, from) || [...protectedRanges, ...code].some((range) => overlap({ from, to }, range))) continue;
    if (mathStart === null) mathStart = from;
    else {
      mathStart = null;
    }
  }
  if (mathStart !== null) unfinishedMath.push({ from: mathStart, to: source.length });
  return { code, math, unfinishedMath };
}

function pendingShells(source: string, tree: Ast): Range[] {
  const protectedRanges = syntaxProtection(source, tree);
  const result: Range[] = [];
  const literal = (from: number, to: number) =>
    escaped(source, from) || protectedRanges.some((range) => overlap({ from, to }, range));
  const closing = (from: number, opening: string, ending: string) => {
    let depth = 1,
      to = from;
    for (; to < source.length && depth; to++) {
      if (escaped(source, to)) continue;
      if (source[to] === opening) depth++;
      else if (source[to] === ending) depth--;
    }
    return { to, complete: depth === 0 };
  };
  for (const match of source.matchAll(/!\[/g)) {
    if (literal(match.index, match.index + 2)) continue;
    const label = closing(match.index + 2, '[', ']');
    const destination = source[label.to] === '(' ? closing(label.to + 1, '(', ')') : null;
    if (!label.complete || (destination && !destination.complete))
      result.push({ from: match.index, to: source.length });
  }
  for (const match of source.matchAll(/\]\(/g)) {
    if (literal(match.index, match.index + 2)) continue;
    const destination = closing(match.index + 2, '(', ')');
    if (!destination.complete) result.push({ from: match.index, to: source.length });
  }
  for (const match of source.matchAll(/<\/?[a-z][a-z\d-]*(?=[\s=>]|$)/gi)) {
    if (!literal(match.index, match.index + match[0].length) && source.indexOf('>', match.index + match[0].length) < 0)
      result.push({ from: match.index, to: source.length });
  }
  return result;
}

/** Inline marks must not consume TeX, URL destinations or unfinished tag text. */
export function protectedTypedEntityRanges(source: string): Range[] {
  const tree = parse(source);
  const literal = literalProtection(source, tree);
  const protectedRanges = [...syntaxProtection(source, tree), ...literal.code, ...literal.unfinishedMath];
  const inside = (from: number, to: number) => protectedRanges.some((range) => overlap({ from, to }, range));
  // Image alt text is consumed as text by Markdown. Converting its markers to
  // editor atoms before ')' arrives would make the final image unrecoverable.
  for (const match of source.matchAll(/!\[/g)) {
    const from = match.index;
    if (escaped(source, from) || inside(from, from + 2)) continue;
    let depth = 1,
      to = from + 2;
    for (; to < source.length && depth; to++) {
      if (escaped(source, to)) continue;
      if (source[to] === '[') depth++;
      else if (source[to] === ']') depth--;
    }
    protectedRanges.push({ from, to });
  }
  // The parser cannot supply a link destination range until the final ')' exists.
  for (const match of source.matchAll(/\]\(/g)) {
    const from = match.index;
    if (escaped(source, from) || inside(from, from + 2)) continue;
    let depth = 1,
      to = from + 2;
    for (; to < source.length && depth; to++) {
      if (escaped(source, to)) continue;
      if (source[to] === '(') depth++;
      else if (source[to] === ')') depth--;
    }
    protectedRanges.push({ from, to });
  }
  for (const match of source.matchAll(/<\/?[a-z][a-z\d-]*(?=[\s=>]|$)/gi)) {
    const from = match.index;
    if (escaped(source, from) || inside(from, from + match[0].length)) continue;
    const end = source.indexOf('>', from + match[0].length);
    protectedRanges.push({ from, to: end < 0 ? source.length : end + 1 });
  }
  return protectedRanges;
}

function eligible(entity: Entity, input: readonly Range[]): boolean {
  return input.some(
    (range) =>
      overlap(range, { from: entity.from, to: entity.bodyFrom }) ||
      overlap(range, { from: entity.bodyTo, to: entity.to }),
  );
}

function standardEntities(source: string, tree: Ast, input: readonly Range[], opaque: Range[]): Entity[] {
  const entities: Entity[] = [];
  const literal = literalProtection(source, tree);
  const pending = pendingShells(source, tree);
  visit(tree, (node) => {
    const range = bounds(node);
    if (!range || escaped(source, range.from)) return;
    if (['inlineCode', 'html', 'definition'].includes(node.type)) return false;
    if (
      ['link', 'image', 'inlineMath'].includes(node.type) &&
      [...literal.code, ...literal.unfinishedMath, ...pending].some((part) => overlap(part, range))
    )
      return false;
    const raw = source.slice(range.from, range.to);
    let entity: Entity | undefined;
    if (node.type === 'link' && node.url && displayUrl(node.url)) {
      if (raw.startsWith('[') && node.children?.length) {
        const first = bounds(node.children[0]),
          last = bounds(node.children.at(-1)!);
        if (first && last)
          entity = {
            ...range,
            bodyFrom: first.from,
            bodyTo: last.to,
            mark: schema.marks.link.create({ href: node.url, title: node.title ?? null }),
          };
      } else if (raw.startsWith('<') && raw.endsWith('>'))
        entity = {
          ...range,
          bodyFrom: range.from + 1,
          bodyTo: range.to - 1,
          mark: schema.marks.link.create({ href: node.url, title: node.title ?? null }),
        };
    } else if (node.type === 'image' && node.url && displayUrl(node.url)) {
      entity = {
        ...range,
        bodyFrom: range.from + 2,
        bodyTo: range.to - 1,
        node: schema.nodes.image.create({ src: node.url, alt: node.alt ?? '', title: node.title ?? null }),
      };
    } else if (
      node.type === 'inlineMath' &&
      node.value &&
      !/[\r\n]/.test(raw) &&
      raw.startsWith('$') &&
      !raw.startsWith('$$') &&
      !raw.endsWith('$$')
    ) {
      entity = {
        ...range,
        bodyFrom: range.from + 1,
        bodyTo: range.to - 1,
        node: schema.nodes.inline_math.create({ latex: node.value }),
      };
    }
    if (
      entity &&
      eligible(entity, input) &&
      !opaque.some(
        (part) =>
          overlap(part, entity.node ? range : { from: entity.from, to: entity.bodyFrom }) ||
          (!entity.node && overlap(part, { from: entity.bodyTo, to: entity.to })),
      )
    )
      entities.push(entity);
    if (node.type === 'image' || node.type === 'inlineMath') return false;
  });
  return entities;
}

function colorEntities(source: string, tree: Ast, input: readonly Range[], opaque: Range[]): Entity[] {
  const literal = literalProtection(source, tree);
  const protectedRanges = [
    ...syntaxProtection(source, tree),
    ...literal.code,
    ...literal.unfinishedMath,
    ...pendingShells(source, tree),
    ...opaque,
  ];
  const stack: { from: number; to: number; color: string }[] = [];
  const entities: Entity[] = [];
  for (const match of source.matchAll(/<color=([^<>\r\n]*)>|<\/color>/g)) {
    const from = match.index,
      to = from + match[0].length;
    if (escaped(source, from) || protectedRanges.some((range) => overlap(range, { from, to }))) continue;
    if (match[1] !== undefined) {
      const color = normalizeColor(match[1]);
      if (color) stack.push({ from, to, color });
    } else if (stack.length) {
      const opening = stack.pop()!;
      const entity = {
        from: opening.from,
        to,
        bodyFrom: opening.to,
        bodyTo: from,
        mark: schema.marks.color.create({ color: opening.color }),
      };
      if (entity.bodyTo > entity.bodyFrom && eligible(entity, input)) entities.push(entity);
    }
  }
  return entities;
}

/** Complete entities edit only their delimiters, retaining unrelated marks and atoms. */
export function applyTypedEntities(tr: Transaction, input: InlineInputRange[]): boolean {
  const entities: Entity[] = [];
  const seen = new Set<number>();
  const collect = (node: EditorNode, pos: number) => {
    if (!node.isTextblock) return;
    if (!['paragraph', 'heading'].includes(node.type.name)) return false;
    if (seen.has(pos)) return false;
    seen.add(pos);
    const start = pos + 1;
    const local = input
      .filter((range) => range.to > start && range.from < start + node.content.size)
      .map((range) => ({ from: Math.max(0, range.from - start), to: Math.min(node.content.size, range.to - start) }));
    if (!local.length) return false;
    let source = '';
    const opaque: Range[] = [];
    node.forEach((child, offset) => {
      if (!child.isText || child.marks.some((mark) => mark.type === schema.marks.code)) {
        source += '\ufffc'.repeat(child.nodeSize);
        opaque.push({ from: offset, to: offset + child.nodeSize });
      } else source += child.text;
    });
    const tree = parse(source);
    for (const entity of [
      ...standardEntities(source, tree, local, opaque),
      ...colorEntities(source, tree, local, opaque),
    ]) {
      entities.push({
        ...entity,
        from: start + entity.from,
        to: start + entity.to,
        bodyFrom: start + entity.bodyFrom,
        bodyTo: start + entity.bodyTo,
      });
    }
    return false;
  };
  for (const range of input) {
    tr.doc.nodesBetween(Math.max(0, range.from - 1), Math.min(tr.doc.content.size, range.to + 1), collect);
  }
  if (!entities.length) return false;
  for (const entity of entities.sort((a, b) => b.to - b.from - (a.to - a.from))) {
    if (entity.mark) tr.addMark(entity.bodyFrom, entity.bodyTo, entity.mark);
  }
  const edits: { from: number; to: number; node?: EditorNode }[] = [];
  for (const entity of entities) {
    if (entity.node) edits.push({ from: entity.from, to: entity.to, node: entity.node });
    else edits.push({ from: entity.from, to: entity.bodyFrom }, { from: entity.bodyTo, to: entity.to });
  }
  for (const edit of edits.sort((a, b) => b.from - a.from)) {
    if (edit.node) {
      const marks = tr.doc.resolve(Math.min(edit.from + 1, edit.to - 1)).marks();
      tr.replaceWith(edit.from, edit.to, edit.node.mark(marks));
    } else tr.delete(edit.from, edit.to);
  }
  return true;
}
