import { Schema } from 'prosemirror-model';
import type { MarkSpec, NodeSpec, Slice } from 'prosemirror-model';
import { normalizeColor } from '../../../lib/markdown-color';

/** Display only safe URL schemes; the original Markdown attributes remain intact. */
export function displayUrl(value: string): string {
  // oxlint-disable-next-line no-control-regex -- 拒绝可能被浏览器 URL 解析忽略的控制字符。
  if (!value || /[\u0000-\u0020\u007f\\]/.test(value) || value.startsWith('//')) return '';
  if (/^mailto:/i.test(value)) {
    const address = value.slice(7);
    return /^[a-z\d.!#$&'*+/=^_`{|}~-]+@[a-z\d](?:[a-z\d.-]*[a-z\d])?$/i.test(address) ? value : '';
  }
  if (/^https?:\/\//i.test(value)) {
    try {
      const url = new URL(value);
      return url.username || url.password ? '' : value;
    } catch {
      return '';
    }
  }
  return /^[a-z][a-z\d+.-]*:/i.test(value) ? '' : value;
}

/** Plain clipboard fallback carries opaque source without changing model textContent. */
export function clipboardText(slice: Slice): string {
  return slice.content.textBetween(0, slice.content.size, '\n\n', (node) => {
    switch (node.type.name) {
      case 'inline_math':
        return `$${node.attrs.latex}$`;
      case 'math_block':
        return `$$\n${node.attrs.latex}\n$$`;
      case 'raw_inline':
      case 'raw_block':
        return node.attrs.source;
      case 'hard_break':
        return '\n';
      default:
        return node.type.spec.leafText?.(node) ?? '';
    }
  });
}

function cellAttrs(dom: HTMLElement) {
  const value = dom.getAttribute('data-editor-align') || dom.style.textAlign || dom.getAttribute('align');
  return { header: dom.tagName === 'TH', align: value && /^(left|center|right)$/.test(value) ? value : null };
}

function codeAttrs(dom: HTMLElement) {
  const code = dom.querySelector('code');
  return {
    language: dom.getAttribute('data-language') ?? /(?:^|\s)language-([^\s]+)/.exec(code?.className ?? '')?.[1] ?? '',
    meta: dom.getAttribute('data-meta') ?? '',
  };
}

function checkedAttr(dom: HTMLElement) {
  const value = dom.getAttribute('data-checked');
  if (value === 'true' || value === 'false') return { checked: value === 'true' };
  const checkbox = [...dom.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')].find(
    (input) => input.closest('li') === dom,
  );
  return { checked: checkbox ? checkbox.checked : null };
}

const nodes: Record<string, NodeSpec> = {
  doc: { content: 'block+' },
  paragraph: { content: 'inline*', group: 'block', parseDOM: [{ tag: 'p' }], toDOM: () => ['p', 0] },
  text: { group: 'inline' },
  hard_break: { inline: true, group: 'inline', selectable: false, parseDOM: [{ tag: 'br' }], toDOM: () => ['br'] },
  heading: {
    attrs: { level: { default: 2 } },
    content: 'inline*',
    group: 'block',
    defining: true,
    parseDOM: [1, 2, 3, 4, 5, 6].map((level) => ({ tag: `h${level}`, attrs: { level } })),
    toDOM: (node) => [`h${node.attrs.level}`, 0],
  },
  blockquote: {
    content: 'block+',
    group: 'block',
    defining: true,
    parseDOM: [{ tag: 'blockquote' }],
    toDOM: () => ['blockquote', 0],
  },
  bullet_list: { content: 'list_item+', group: 'block', parseDOM: [{ tag: 'ul' }], toDOM: () => ['ul', 0] },
  ordered_list: {
    attrs: { start: { default: 1 } },
    content: 'list_item+',
    group: 'block',
    parseDOM: [{ tag: 'ol', getAttrs: (dom) => ({ start: Number(dom.getAttribute('start') || 1) }) }],
    toDOM: (node) => ['ol', { start: node.attrs.start }, 0],
  },
  list_item: {
    attrs: { checked: { default: null } },
    content: 'paragraph block*',
    defining: true,
    parseDOM: [{ tag: 'li', getAttrs: checkedAttr }],
    toDOM: (node) => ['li', { 'data-checked': node.attrs.checked }, 0],
  },
  code_block: {
    attrs: { language: { default: '' }, meta: { default: '' } },
    content: 'text*',
    marks: '',
    group: 'block',
    code: true,
    defining: true,
    parseDOM: [{ tag: 'pre', preserveWhitespace: 'full', getAttrs: codeAttrs }],
    toDOM: (node) => ['pre', { 'data-language': node.attrs.language, 'data-meta': node.attrs.meta }, ['code', 0]],
  },
  horizontal_rule: { group: 'block', parseDOM: [{ tag: 'hr' }], toDOM: () => ['hr'] },
  image: {
    inline: true,
    group: 'inline',
    atom: true,
    draggable: true,
    attrs: { src: {}, alt: { default: '' }, title: { default: null } },
    parseDOM: [
      {
        tag: 'img[data-editor-src]',
        getAttrs: (dom) => ({
          src: dom.getAttribute('data-editor-src'),
          alt: dom.getAttribute('alt') || '',
          title: dom.getAttribute('title'),
        }),
      },
      {
        tag: 'img[src]',
        getAttrs: (dom) => ({
          src: dom.getAttribute('src'),
          alt: dom.getAttribute('alt') || '',
          title: dom.getAttribute('title'),
        }),
      },
    ],
    toDOM: (node) => [
      'img',
      {
        src: displayUrl(node.attrs.src) || null,
        'data-editor-src': node.attrs.src,
        alt: node.attrs.alt,
        title: node.attrs.title,
      },
    ],
  },
  table: {
    content: 'table_row+',
    group: 'block',
    isolating: true,
    parseDOM: [{ tag: 'table' }],
    toDOM: () => ['table', ['tbody', 0]],
  },
  table_row: { content: 'table_cell+', parseDOM: [{ tag: 'tr' }], toDOM: () => ['tr', 0] },
  table_cell: {
    attrs: { align: { default: null }, header: { default: false } },
    content: 'paragraph',
    isolating: true,
    parseDOM: [
      { tag: 'td', getAttrs: cellAttrs },
      { tag: 'th', getAttrs: cellAttrs },
    ],
    toDOM: (node) => [
      node.attrs.header ? 'th' : 'td',
      {
        'data-editor-align': /^(left|center|right)$/.test(node.attrs.align) ? node.attrs.align : null,
        style: /^(left|center|right)$/.test(node.attrs.align) ? `text-align:${node.attrs.align}` : null,
      },
      0,
    ],
  },
  inline_math: {
    inline: true,
    group: 'inline',
    atom: true,
    attrs: { latex: { default: '' } },
    parseDOM: [
      {
        tag: 'span[data-editor-node="inline_math"][data-latex]',
        getAttrs: (dom) => ({ latex: dom.getAttribute('data-latex') }),
      },
    ],
    toDOM: (node) => [
      'span',
      { class: 'editor-math', 'data-editor-node': 'inline_math', 'data-latex': node.attrs.latex },
      `$${node.attrs.latex}$`,
    ],
  },
  math_block: {
    group: 'block',
    atom: true,
    attrs: { latex: { default: '' } },
    parseDOM: [
      {
        tag: 'div[data-editor-node="math_block"][data-latex]',
        getAttrs: (dom) => ({ latex: dom.getAttribute('data-latex') }),
      },
    ],
    toDOM: (node) => [
      'div',
      { class: 'editor-math', 'data-editor-node': 'math_block', 'data-latex': node.attrs.latex },
      `$$\n${node.attrs.latex}\n$$`,
    ],
  },
  raw_inline: {
    inline: true,
    group: 'inline',
    atom: true,
    attrs: { source: {} },
    parseDOM: [
      {
        tag: 'code[data-editor-node="raw_inline"]',
        priority: 100,
        getAttrs: (dom) => ({ source: dom.getAttribute('data-source') ?? dom.textContent ?? '' }),
      },
    ],
    toDOM: (node) => [
      'code',
      { class: 'editor-raw-inline', 'data-editor-node': 'raw_inline', 'data-source': node.attrs.source },
      node.attrs.source,
    ],
  },
  raw_block: {
    group: 'block',
    atom: true,
    attrs: { source: {}, kind: { default: '原文' } },
    parseDOM: [
      {
        tag: 'pre[data-editor-node="raw_block"]',
        priority: 100,
        getAttrs: (dom) => ({
          source: dom.getAttribute('data-source') ?? dom.textContent ?? '',
          kind: dom.getAttribute('data-kind') ?? '原文',
        }),
      },
    ],
    toDOM: (node) => [
      'pre',
      {
        class: 'editor-raw-block',
        'data-editor-node': 'raw_block',
        'data-source': node.attrs.source,
        'data-kind': node.attrs.kind,
      },
      node.attrs.source,
    ],
  },
};

const marks: Record<string, MarkSpec> = {
  strong: { parseDOM: [{ tag: 'strong' }, { tag: 'b' }], toDOM: () => ['strong', 0] },
  em: { parseDOM: [{ tag: 'em' }, { tag: 'i' }], toDOM: () => ['em', 0] },
  strike: { parseDOM: [{ tag: 'del' }, { tag: 's' }], toDOM: () => ['del', 0] },
  highlight: { parseDOM: [{ tag: 'mark' }], toDOM: () => ['mark', 0] },
  code: { excludes: '', parseDOM: [{ tag: 'code' }], toDOM: () => ['code', 0] },
  link: {
    attrs: { href: {}, title: { default: null } },
    inclusive: false,
    parseDOM: [
      {
        tag: 'a[data-editor-href]',
        getAttrs: (dom) => ({ href: dom.getAttribute('data-editor-href'), title: dom.getAttribute('title') }),
      },
      { tag: 'a[href]', getAttrs: (dom) => ({ href: dom.getAttribute('href'), title: dom.getAttribute('title') }) },
    ],
    toDOM: (mark) => [
      'a',
      {
        href: displayUrl(mark.attrs.href) || null,
        'data-editor-href': mark.attrs.href,
        title: mark.attrs.title,
        rel: 'noopener noreferrer',
      },
      0,
    ],
  },
  color: {
    attrs: { color: {} },
    parseDOM: [
      {
        tag: 'span[data-editor-color]',
        getAttrs: (dom) => {
          const color = normalizeColor(dom.getAttribute('data-editor-color') || '');
          return color ? { color } : false;
        },
      },
      {
        style: 'color',
        getAttrs: (value) => {
          const color = normalizeColor(value);
          return color ? { color } : false;
        },
      },
    ],
    toDOM: (mark) => {
      const color = normalizeColor(mark.attrs.color);
      return ['span', { 'data-editor-color': color, style: color ? `color:${color}` : null }, 0];
    },
  },
};

export const editorSchema = new Schema({ nodes, marks });
