import { unified } from 'unified';
import remarkParse from 'remark-parse';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import remarkStringify from 'remark-stringify';
import type { Mark, Node as EditorNode } from 'prosemirror-model';
import { remarkColor } from '../../../lib/markdown-color';
import { remarkHighlight } from '../../../lib/markdown-highlight';
import { editorSchema as schema } from './schema';

interface Ast {
  type: string;
  children?: Ast[];
  value?: string;
  depth?: number;
  ordered?: boolean;
  start?: number | null;
  spread?: boolean;
  checked?: boolean | null;
  lang?: string | null;
  meta?: string | null;
  url?: string;
  alt?: string | null;
  title?: string | null;
  align?: (string | null)[];
  color?: string;
  position?: { start: { offset?: number }; end: { offset?: number } };
}

const parser = unified().use(remarkParse).use(remarkGfm).use(remarkMath).use(remarkHighlight).use(remarkColor);
const writer = unified()
  .use(remarkStringify, {
    bullet: '-',
    fences: true,
    join: [
      (left, right, parent) => {
        if (parent.type !== 'listItem') return;
        // A non-1 ordered marker cannot interrupt a paragraph. These separators
        // also stop lazy continuations from swallowing sibling blocks into a list/quote.
        if (
          ['paragraph', 'blockquote'].includes(left.type) &&
          right.type === 'list' &&
          right.ordered &&
          (right.start ?? 1) !== 1
        )
          return 1;
        if (['list', 'blockquote'].includes(left.type) && ['paragraph', 'html', 'blockquote'].includes(right.type))
          return 1;
      },
    ],
  })
  .use(remarkGfm)
  .use(remarkMath)
  .use(remarkHighlight)
  .use(remarkColor);

/** Original block text survives unrelated transactions, including unknown syntax. */
export class MarkdownDocument {
  readonly doc: EditorNode;
  private originals = new WeakMap<EditorNode, { before: string; source: string }>();
  private leading = '';
  private trailing = '';

  constructor(readonly source: string) {
    const tree = parser.runSync(parser.parse(source), source) as unknown as Ast;
    let previous = 0;
    const blocks = (tree.children || []).map((ast, index) => {
      const node = this.block(ast);
      const start = ast.position?.start.offset ?? previous;
      const end = ast.position?.end.offset ?? start;
      if (index === 0) this.leading = source.slice(0, start);
      this.originals.set(node, {
        before: index === 0 ? '' : source.slice(previous, start),
        source: source.slice(start, end),
      });
      previous = end;
      return node;
    });
    if (!blocks.length) this.leading = source;
    this.trailing = blocks.length ? source.slice(previous) : '';
    this.doc = schema.nodes.doc.create(null, blocks.length ? blocks : schema.nodes.paragraph.create());
  }

  serialize(doc: EditorNode): string {
    if (doc.eq(this.doc)) return this.source;
    let output = this.leading;
    doc.forEach((node, _offset, index) => {
      const original = this.originals.get(node);
      const body = original?.source ?? this.stringify(this.astBlock(node));
      // An original first block can move behind a newly inserted block. Its
      // stored prefix was empty only because it originally opened the document.
      const before = index ? original?.before || '\n\n' : original?.before || '';
      output += before + body;
    });
    return output + this.trailing;
  }

  private raw(ast: Ast): string {
    const start = ast.position?.start.offset;
    const end = ast.position?.end.offset;
    return start !== undefined && end !== undefined ? this.source.slice(start, end) : ast.value || '';
  }

  private inline(items: Ast[] = [], marks: Mark[] = []): EditorNode[] {
    return items.flatMap((ast): EditorNode[] => {
      if (ast.type === 'text') return ast.value ? [schema.text(ast.value, marks)] : [];
      const markName = {
        strong: 'strong',
        emphasis: 'em',
        delete: 'strike',
        highlight: 'highlight',
        link: 'link',
        color: 'color',
      }[ast.type];
      if (markName) {
        const attrs =
          ast.type === 'link'
            ? { href: ast.url, title: ast.title }
            : ast.type === 'color'
              ? { color: ast.color }
              : null;
        return this.inline(ast.children, [...marks, schema.marks[markName].create(attrs)]);
      }
      if (ast.type === 'inlineCode')
        return ast.value ? [schema.text(ast.value, [...marks, schema.marks.code.create()])] : [];
      if (ast.type === 'break') return [schema.nodes.hard_break.create(null, null, marks)];
      if (ast.type === 'image')
        return [schema.nodes.image.create({ src: ast.url, alt: ast.alt, title: ast.title }, null, marks)];
      if (ast.type === 'inlineMath') return [schema.nodes.inline_math.create({ latex: ast.value }, null, marks)];
      return [schema.nodes.raw_inline.create({ source: this.raw(ast) }, null, marks)];
    });
  }

  private block(ast: Ast): EditorNode {
    const children = ast.children || [];
    switch (ast.type) {
      case 'paragraph':
        return schema.nodes.paragraph.create(null, this.inline(children));
      case 'heading':
        return schema.nodes.heading.create({ level: ast.depth }, this.inline(children));
      case 'blockquote':
        return schema.nodes.blockquote.create(
          null,
          children.map((child) => this.block(child)),
        );
      case 'list':
        return schema.nodes[ast.ordered ? 'ordered_list' : 'bullet_list'].create(
          { start: ast.start ?? 1 },
          children.map((child) => this.block(child)),
        );
      case 'listItem': {
        const blocks = children.map((child) => this.block(child));
        if (blocks[0]?.type !== schema.nodes.paragraph) blocks.unshift(schema.nodes.paragraph.create());
        return schema.nodes.list_item.create({ checked: ast.checked ?? null }, blocks);
      }
      case 'code':
        return schema.nodes.code_block.create(
          { language: ast.lang || '', meta: ast.meta || '' },
          ast.value ? schema.text(ast.value) : null,
        );
      case 'thematicBreak':
        return schema.nodes.horizontal_rule.create();
      case 'math':
        return schema.nodes.math_block.create({ latex: ast.value });
      case 'table':
        return schema.nodes.table.create(
          null,
          children.map((row, rowIndex) =>
            schema.nodes.table_row.create(
              null,
              (row.children || []).map((cell, index) =>
                schema.nodes.table_cell.create(
                  { header: rowIndex === 0, align: ast.align?.[index] ?? null },
                  schema.nodes.paragraph.create(null, this.inline(cell.children)),
                ),
              ),
            ),
          ),
        );
      default:
        return schema.nodes.raw_block.create({ source: this.raw(ast), kind: ast.type });
    }
  }

  private astInline(node: EditorNode): Ast[] {
    const children: Ast[] = [];
    node.forEach((child) => {
      let ast: Ast;
      switch (child.type.name) {
        case 'text':
          ast = {
            type: child.marks.some((mark) => mark.type === schema.marks.code) ? 'inlineCode' : 'text',
            value: child.text || '',
          };
          break;
        case 'hard_break':
          ast = { type: 'break' };
          break;
        case 'image':
          ast = { type: 'image', url: child.attrs.src, alt: child.attrs.alt, title: child.attrs.title };
          break;
        case 'inline_math':
          ast = { type: 'inlineMath', value: child.attrs.latex };
          break;
        default:
          ast = { type: 'html', value: child.attrs.source || child.textContent };
          break;
      }
      // Keep a highlight span outside other marks so adjacent colored/linked
      // text remains one valid ==span== rather than delimiters around spaces.
      const marks = [
        ...child.marks.filter((mark) => mark.type.name !== 'highlight'),
        ...child.marks.filter((mark) => mark.type.name === 'highlight'),
      ];
      for (const mark of marks) {
        if (mark.type.name !== 'code') {
          const name = {
            strong: 'strong',
            em: 'emphasis',
            strike: 'delete',
            highlight: 'highlight',
            link: 'link',
            color: 'color',
          }[mark.type.name];
          if (name)
            ast = {
              type: name,
              children: [ast],
              ...(name === 'link'
                ? { url: mark.attrs.href, title: mark.attrs.title }
                : name === 'color'
                  ? { color: mark.attrs.color }
                  : {}),
            };
        }
      }
      // Merge adjacent equivalent marks so bold words do not gain stray delimiters.
      const last = children[children.length - 1];
      if (
        last &&
        last.type === ast.type &&
        ast.type !== 'text' &&
        ast.children &&
        last.children &&
        last.url === ast.url &&
        last.color === ast.color &&
        last.title === ast.title
      )
        last.children.push(...ast.children);
      else if (last?.type === 'text' && ast.type === 'text') last.value = (last.value || '') + ast.value;
      else children.push(ast);
    });
    return children;
  }

  private astBlock(node: EditorNode): Ast {
    const children: Ast[] = [];
    node.forEach((child) => children.push(this.astBlock(child)));
    switch (node.type.name) {
      case 'paragraph':
        return { type: 'paragraph', children: this.astInline(node) };
      case 'heading':
        return { type: 'heading', depth: node.attrs.level, children: this.astInline(node) };
      case 'blockquote':
        return { type: 'blockquote', children };
      // Generated lists stay tight; remark still inserts separators needed to
      // distinguish multiple paragraphs or opaque HTML inside an item.
      case 'bullet_list':
      case 'ordered_list':
        return {
          type: 'list',
          ordered: node.type.name === 'ordered_list',
          start: node.attrs.start ?? 1,
          spread: false,
          children,
        };
      case 'list_item':
        return { type: 'listItem', checked: node.attrs.checked, spread: false, children };
      case 'code_block':
        return {
          type: 'code',
          lang: node.attrs.language || null,
          meta: node.attrs.meta || null,
          value: node.textContent,
        };
      case 'horizontal_rule':
        return { type: 'thematicBreak' };
      case 'math_block':
        return { type: 'math', value: node.attrs.latex };
      case 'table': {
        const rows: Ast[] = [];
        const align: (string | null)[] = [];
        node.forEach((row, _offset, rowIndex) => {
          const cells: Ast[] = [];
          row.forEach((cell) => {
            if (rowIndex === 0) align.push(cell.attrs.align);
            cells.push({
              type: 'tableCell',
              children: this.astInline(cell.firstChild || schema.nodes.paragraph.create()),
            });
          });
          rows.push({ type: 'tableRow', children: cells });
        });
        return { type: 'table', align, children: rows };
      }
      default:
        return { type: 'html', value: node.attrs.source || node.textContent };
    }
  }

  private stringify(ast: Ast): string {
    if (ast.type === 'html') return ast.value || '';
    return writer
      .stringify({ type: 'root', children: [ast] } as Parameters<typeof writer.stringify>[0])
      .replace(/\n$/, '');
  }
}
