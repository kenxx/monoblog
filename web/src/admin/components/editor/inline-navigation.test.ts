// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EditorState, NodeSelection, TextSelection } from 'prosemirror-state';
import { EditorView } from 'prosemirror-view';
import { closeHistory, redo, undo } from 'prosemirror-history';
import type { Mark, Node as EditorNode } from 'prosemirror-model';
import { editorSchema as schema } from './schema';
import { editorPlugins } from './commands';
import { exitInlineFormat } from './inline-navigation';

let view: EditorView | null = null;
beforeEach(() => {
  document.body.innerHTML = '<div id="editor"></div>';
  Object.defineProperty(Range.prototype, 'getClientRects', { configurable: true, value: () => [] });
  Object.defineProperty(Range.prototype, 'getBoundingClientRect', { configurable: true, value: () => new DOMRect() });
  vi.spyOn(window, 'scrollBy').mockImplementation(() => {});
});
afterEach(() => {
  view?.destroy();
  view = null;
  vi.restoreAllMocks();
});
function editor(children: EditorNode[], position?: number) {
  const doc = schema.nodes.doc.create(null, schema.nodes.paragraph.create(null, children));
  view = new EditorView(document.getElementById('editor')!, {
    state: EditorState.create({
      schema,
      doc,
      selection: position === undefined ? TextSelection.atEnd(doc) : TextSelection.create(doc, position),
      plugins: editorPlugins(),
    }),
  });
  return view;
}
function right(init: KeyboardEventInit = {}) {
  const event = new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true, ...init });
  view!.dom.dispatchEvent(event);
  return event.defaultPrevented;
}
const formats: [string, Mark][] = [
  ...['strong', 'em', 'strike', 'highlight', 'code'].map((name): [string, Mark] => [name, schema.marks[name].create()]),
  ['color', schema.marks.color.create({ color: 'red' })],
  ['link', schema.marks.link.create({ href: '/post/' })],
];

describe('右箭头从行内格式末尾退出到普通输入', () => {
  it.each(formats)('%s 末尾不插入占位字、不改文档，后续字保持普通格式', (_name, mark) => {
    const view = editor([schema.text('formatted', [mark])]);
    // A deliberate typing mode also covers non-inclusive link marks.
    view.dispatch(view.state.tr.setStoredMarks([mark]));
    const before = view.state.doc,
      position = view.state.selection.from;
    expect(right()).toBe(true);
    expect(view.state.doc.eq(before)).toBe(true);
    expect(view.state.selection.from).toBe(position);
    expect(view.state.storedMarks).toEqual([]);
    view.dispatch(view.state.tr.insertText('plain'));
    expect(view.state.doc.textContent).toBe('formattedplain');
    expect(view.state.doc.firstChild!.firstChild!.marks).toEqual([mark]);
    expect(view.state.doc.firstChild!.lastChild!.marks).toEqual([]);
  });

  it('已有内容的末尾自然继承格式时也能退出，连续按右箭头不被锁住', () => {
    const view = editor([schema.text('italic', [schema.marks.em.create()]), schema.text(' after')], 7);
    expect(view.state.storedMarks).toBeNull();
    expect(right()).toBe(true);
    expect(right()).toBe(false);
    view.dispatch(view.state.tr.insertText('plain'));
    expect(view.state.doc.textContent).toBe('italicplain after');
    expect(view.state.doc.firstChild!.child(1).marks).toEqual([]);
  });

  it('格式内部保留正常向右移动，不提前截断格式', () => {
    const view = editor([schema.text('italic', [schema.marks.em.create()])], 3);
    expect(exitInlineFormat(view.state)).toBe(false);
    expect(right()).toBe(false);
    expect(view.state.storedMarks).toBeNull();
  });

  it('嵌套格式结束时全部退出，右侧仍在外层格式内的文字保持原样', () => {
    const strong = schema.marks.strong.create(),
      em = schema.marks.em.create();
    const view = editor([schema.text('both', [strong, em]), schema.text('bold', [strong])], 5);
    expect(right()).toBe(true);
    view.dispatch(view.state.tr.insertText('plain'));
    expect(view.state.doc.firstChild!.child(1).text).toBe('plain');
    expect(view.state.doc.firstChild!.child(1).marks).toEqual([]);
    expect(view.state.doc.firstChild!.lastChild!.marks).toEqual([strong]);
  });

  it('非 inclusive 链接在外层格式内结束时，右箭头也退出所有格式', () => {
    const strong = schema.marks.strong.create(),
      link = schema.marks.link.create({ href: '/post/' });
    const view = editor([schema.text('link', [strong, link]), schema.text('bold', [strong])], 5);
    expect(view.state.selection.$from.marks()).toEqual([strong]);
    expect(right()).toBe(true);
    view.dispatch(view.state.tr.insertText('plain'));
    expect(view.state.doc.firstChild!.child(1).marks).toEqual([]);
    expect(view.state.doc.firstChild!.lastChild!.marks).toEqual([strong]);
  });

  it('相邻颜色值不相同时可退出，已有右侧颜色不变', () => {
    const red = schema.marks.color.create({ color: 'red' }),
      blue = schema.marks.color.create({ color: 'blue' });
    const view = editor([schema.text('red', [red]), schema.text('blue', [blue])], 4);
    expect(right()).toBe(true);
    view.dispatch(view.state.tr.insertText('plain'));
    expect(view.state.doc.firstChild!.child(1).marks).toEqual([]);
    expect(view.state.doc.firstChild!.lastChild!.marks).toEqual([blue]);
  });

  it.each([
    schema.nodes.image.create({ src: '/photo.png' }),
    schema.nodes.inline_math.create({ latex: 'x^2' }),
    schema.nodes.raw_inline.create({ source: '<custom>raw</custom>' }),
  ])('选中的行内节点 %j 右移到节点后，后续字不继承节点格式', (node) => {
    const view = editor([node.mark([schema.marks.em.create()])]);
    view.dispatch(view.state.tr.setSelection(NodeSelection.create(view.state.doc, 1)));
    const before = view.state.doc;
    expect(right()).toBe(true);
    expect(view.state.selection).toBeInstanceOf(TextSelection);
    expect(view.state.selection.from).toBe(2);
    expect(view.state.doc.eq(before)).toBe(true);
    view.dispatch(view.state.tr.insertText('plain'));
    expect(view.state.doc.firstChild!.lastChild!.marks).toEqual([]);
  });

  it.each([
    { shiftKey: true },
    { ctrlKey: true },
    { metaKey: true },
    { altKey: true },
    { isComposing: true },
    { keyCode: 229 },
  ])('选择、单词移动和输入法组合 %j 保留原有键盘行为', (init) => {
    const view = editor([schema.text('italic', [schema.marks.em.create()])]);
    expect(right(init)).toBe(false);
    expect(view.state.storedMarks).toBeNull();
  });

  it('文本选区、禁用编辑器、代码块和普通字不消费右箭头', () => {
    const view = editor([schema.text('italic', [schema.marks.em.create()])]);
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, 1, 3)));
    expect(exitInlineFormat(view.state)).toBe(false);
    view.dispatch(view.state.tr.setSelection(TextSelection.atEnd(view.state.doc)));
    view.setProps({ editable: () => false });
    expect(right()).toBe(false);
    const doc = schema.nodes.doc.create(null, schema.nodes.code_block.create(null, schema.text('*literal*')));
    const state = EditorState.create({ schema, doc, selection: TextSelection.atEnd(doc) });
    expect(exitInlineFormat(state.apply(state.tr.setStoredMarks([schema.marks.em.create()])))).toBe(false);
    view.setProps({ editable: () => true });
    view.updateState(
      EditorState.create({
        schema,
        doc: schema.nodes.doc.create(null, schema.nodes.paragraph.create(null, schema.text('plain'))),
        plugins: editorPlugins(),
      }),
    );
    expect(right()).toBe(false);
  });

  it('空格式输入模式可退出，撤销重做普通字不会恢复旧格式', () => {
    const view = editor([]);
    view.dispatch(view.state.tr.setStoredMarks([schema.marks.em.create()]));
    expect(right()).toBe(true);
    view.dispatch(closeHistory(view.state.tr.insertText('plain')));
    expect(undo(view.state, view.dispatch)).toBe(true);
    expect(view.state.doc.textContent).toBe('');
    expect(view.state.storedMarks).toEqual([]);
    expect(redo(view.state, view.dispatch)).toBe(true);
    expect(view.state.doc.firstChild!.firstChild!.marks).toEqual([]);
  });
});
