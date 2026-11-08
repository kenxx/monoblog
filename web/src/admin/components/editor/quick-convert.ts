import { Fragment } from 'prosemirror-model';
import type { Mark, Node as EditorNode } from 'prosemirror-model';
import { closeHistory } from 'prosemirror-history';
import { TextSelection } from 'prosemirror-state';
import type { EditorState, Transaction } from 'prosemirror-state';
import { editorSchema as schema } from './schema';
import { MarkdownDocument } from './codec';
import { inlineContent } from './inline-convert';

export type BlockStyle =
  | 'paragraph'
  | 'heading1'
  | 'heading2'
  | 'heading3'
  | 'heading4'
  | 'heading5'
  | 'heading6'
  | 'bullet'
  | 'ordered'
  | 'task'
  | 'quote'
  | 'code';

function inline(text: string): Fragment {
  if (!text) return Fragment.empty;
  const document = new MarkdownDocument(text).doc;
  return document.childCount === 1 && document.firstChild?.type === schema.nodes.paragraph
    ? document.firstChild.content
    : Fragment.from(schema.text(text));
}

function block(
  style: BlockStyle,
  content: Fragment,
  options: { language?: string; start?: number; checked?: boolean } = {},
): EditorNode {
  const body = style === 'code' ? content : inlineContent(content);
  const paragraph = schema.nodes.paragraph.create(null, body);
  if (style.startsWith('heading')) return schema.nodes.heading.create({ level: Number(style.slice(-1)) }, body);
  if (style === 'quote') return schema.nodes.blockquote.create(null, paragraph);
  if (style === 'bullet' || style === 'ordered' || style === 'task') {
    return schema.nodes[style === 'ordered' ? 'ordered_list' : 'bullet_list'].create(
      style === 'ordered' ? { start: options.start ?? 1 } : null,
      schema.nodes.list_item.create({ checked: style === 'task' ? (options.checked ?? false) : null }, paragraph),
    );
  }
  if (style === 'code') {
    const source = new MarkdownDocument('').serialize(schema.nodes.doc.create(null, paragraph));
    return schema.nodes.code_block.create({ language: options.language ?? '' }, source ? schema.text(source) : null);
  }
  return paragraph;
}

/** Replace one paragraph in a single undoable transaction, preserving its siblings. */
function replace(state: EditorState, node: EditorNode, marks?: readonly Mark[]): Transaction | null {
  const { $from } = state.selection;
  if ($from.depth < 1) return null;
  const parent = $from.node(-1);
  const index = $from.index(-1);
  if (!parent.canReplace(index, index + 1, Fragment.from(node))) return null;
  const from = $from.before();
  const to = $from.after();
  const tr = state.tr.replaceWith(from, to, node);
  tr.setSelection(TextSelection.near(tr.doc.resolve(from + node.nodeSize - 1), -1));
  tr.setStoredMarks(marks ?? []);
  return closeHistory(tr).scrollIntoView();
}

export function paragraphAtCursor(state: EditorState): EditorNode | null {
  const { $from, empty } = state.selection;
  return empty && $from.parent.type === schema.nodes.paragraph ? $from.parent : null;
}

export function convertSlash(state: EditorState, from: number, to: number, style: BlockStyle): Transaction | null {
  const paragraph = paragraphAtCursor(state);
  if (!paragraph) return null;
  const start = state.selection.$from.start();
  const content = paragraph.content.cut(0, from - start).append(paragraph.content.cut(to - start));
  return replace(state, block(style, content));
}

/** Read only the leading text run; atoms never become part of a block marker. */
function blockPrefix(paragraph: EditorNode): string {
  let prefix = '';
  for (let index = 0; index < paragraph.childCount; index++) {
    const child = paragraph.child(index);
    if (!child.isText || child.marks.some((mark) => mark.type === schema.marks.code)) break;
    prefix += child.text;
  }
  // A bare marker requires the actual end of the paragraph, not the end of a
  // text run immediately followed by code or an atom without a separator.
  return prefix.length < paragraph.content.size ? `${prefix}\ufffc` : prefix;
}

/** Enter block shortcuts cut only their literal prefix, retaining existing inline nodes. */
export function convertEnter(state: EditorState): Transaction | null {
  const paragraph = paragraphAtCursor(state);
  if (!paragraph || state.selection.$from.parentOffset !== paragraph.content.size) return null;
  const prefix = blockPrefix(paragraph);
  const heading = prefix.match(/^(#{1,6})(?:[ \t]+|$)/);
  if (heading)
    return replace(state, block(`heading${heading[1].length}` as BlockStyle, paragraph.content.cut(heading[0].length)));
  const task = prefix.match(/^-[ \t]+\[([ xX])\](?:[ \t]+|$)/);
  if (task) {
    return replace(
      state,
      block('task', paragraph.content.cut(task[0].length), { checked: task[1].toLowerCase() === 'x' }),
    );
  }
  const list = prefix.match(/^-(?:[ \t]+|$)/);
  if (list) return replace(state, block('bullet', paragraph.content.cut(list[0].length)));
  const ordered = prefix.match(/^(\d{1,9})[.)](?:[ \t]+|$)/);
  if (ordered)
    return replace(state, block('ordered', paragraph.content.cut(ordered[0].length), { start: Number(ordered[1]) }));
  const quote = prefix.match(/^>[ \t]?/);
  if (quote) return replace(state, block('quote', paragraph.content.cut(quote[0].length)));
  let plain = true;
  paragraph.forEach((node) => {
    if (!node.isText || node.marks.length) plain = false;
  });
  if (!plain) return null;
  const source = paragraph.textContent;
  const code = source.match(/^```(?:\[([a-zA-Z\d_+.-]*)\]|([a-zA-Z\d_+.-]*))[ \t]*$/);
  if (code) return replace(state, schema.nodes.code_block.create({ language: code[1] || code[2] || '' }));
  // Triple backticks and thematic rules are not partial inline-mark shortcuts.
  if (/^(?:`{2,}|-{3,}|={3,})/.test(source)) return null;
  const delimiters = [
    { text: '**', name: 'strong' },
    { text: '--', name: 'strike' },
    { text: '==', name: 'highlight' },
    { text: '`', name: 'code' },
  ];
  for (const delimiter of delimiters) {
    if (!source.startsWith(delimiter.text)) continue;
    const mark = schema.marks[delimiter.name];
    if (!mark) return null;
    const body = source.slice(delimiter.text.length);
    if (!body) return replace(state, schema.nodes.paragraph.create(), [mark.create()]);
    // Closed/mixed expressions belong to the shared inline converter; applying
    // a mark to this entire paragraph would also format trailing ordinary text.
    if (body.includes(delimiter.text)) return null;
    const content = delimiter.name === 'code' ? Fragment.from(schema.text(body, [mark.create()])) : inline(body);
    const marked: EditorNode[] = [];
    content.forEach((node) => marked.push(node.mark(mark.create().addToSet(node.marks))));
    return replace(state, schema.nodes.paragraph.create(null, marked), [mark.create()]);
  }
  return null;
}
