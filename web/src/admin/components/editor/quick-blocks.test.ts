// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EditorState, TextSelection } from 'prosemirror-state';
import { EditorView } from 'prosemirror-view';
import { undo } from 'prosemirror-history';
import type { Node as EditorNode } from 'prosemirror-model';
import { editorSchema as schema } from './schema';
import { editorPlugins } from './commands';
import { MarkdownDocument } from './codec';
import { convertEnter } from './quick-convert';
import { quickInputPlugin } from './quick-input';

let view: EditorView | null;
beforeEach(() => {
  document.body.innerHTML = '<div id="editor"></div>';
  Object.defineProperty(Range.prototype, 'getClientRects', { configurable: true, value: () => [] });
  Object.defineProperty(Range.prototype, 'getBoundingClientRect', {
    configurable: true,
    value: () => new DOMRect(0, 0, 1, 20),
  });
  vi.spyOn(window, 'scrollBy').mockImplementation(() => {});
});
afterEach(() => {
  view?.destroy();
  view = null;
  vi.restoreAllMocks();
});

function editor(content: string | EditorNode, position?: number) {
  const doc =
    typeof content === 'string'
      ? schema.nodes.doc.create(null, schema.nodes.paragraph.create(null, content ? schema.text(content) : null))
      : content;
  view = new EditorView(document.getElementById('editor')!, {
    state: EditorState.create({ schema, doc, plugins: [quickInputPlugin(), ...editorPlugins()] }),
  });
  view.dispatch(
    view.state.tr.setSelection(position === undefined ? TextSelection.atEnd(doc) : TextSelection.create(doc, position)),
  );
  view.focus();
  return view;
}
function enter(init: KeyboardEventInit = {}) {
  view!.dom.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true, ...init }));
}
function source() {
  return new MarkdownDocument('').serialize(view!.state.doc);
}
function paragraph(value: string) {
  return schema.nodes.paragraph.create(null, value ? schema.text(value) : null);
}

describe('有序列表与引用快捷块', () => {
  it.each([
    ['1. 内容', 1, '内容'],
    ['1.', 1, ''],
    ['3.', 3, ''],
    ['3. 内容', 3, '内容'],
    ['1) 内容', 1, '内容'],
    ['12) 内容', 12, '内容'],
    ['0. 内容', 0, '内容'],
  ])('%s 转有序列表并保留起始编号，Markdown往返与单步撤销一致', (input, start, body) => {
    editor(input as string);
    const before = view!.state.doc;
    enter();
    const list = view!.state.doc.firstChild!;
    expect(list.type.name).toBe('ordered_list');
    expect(list.attrs.start).toBe(start);
    expect(list.textContent).toBe(body);
    const restored = new MarkdownDocument(source()).doc.firstChild!;
    expect(restored.type.name).toBe('ordered_list');
    expect(restored.attrs.start).toBe(start);
    expect(restored.textContent).toBe(body);
    expect(undo(view!.state, view!.dispatch)).toBe(true);
    expect(view!.state.doc.eq(before)).toBe(true);
    expect(undo(view!.state, view!.dispatch)).toBe(false);
  });

  it('3号列表后按Enter续为4号，空项再Enter退出为普通段落', () => {
    editor('3. 第一项');
    enter();
    enter();
    const list = view!.state.doc.firstChild!;
    expect(list.attrs.start).toBe(3);
    expect(list.childCount).toBe(2);
    expect(view!.state.selection.$from.parent.type.name).toBe('paragraph');
    expect(source()).toContain('4.');
    enter();
    expect(view!.state.doc.childCount).toBe(2);
    expect(view!.state.doc.firstChild!.attrs.start).toBe(3);
    expect(view!.state.doc.firstChild!.childCount).toBe(1);
    expect(view!.state.doc.lastChild!.type.name).toBe('paragraph');
    expect(view!.state.selection.$from.depth).toBe(1);
  });

  it.each(['> 引用内容', '>', '>无空格引用'])('%s 建立引用且可以单步恢复原文', (input) => {
    editor(input);
    const before = view!.state.doc;
    enter();
    expect(view!.state.doc.firstChild!.type.name).toBe('blockquote');
    expect(view!.state.doc.textContent).toBe(input.replace(/^> ?/, ''));
    expect(undo(view!.state, view!.dispatch)).toBe(true);
    expect(view!.state.doc.eq(before)).toBe(true);
  });

  it.each([
    ['- [ ] 待办', false],
    ['- [x] 完成', true],
    ['- [X]', true],
    ['- [ ]', false],
  ])('%s 创建任务项且序列化保留勾选状态', (input, checked) => {
    editor(input as string);
    enter();
    const list = view!.state.doc.firstChild!;
    expect(list.type.name).toBe('bullet_list');
    expect(list.firstChild!.attrs.checked).toBe(checked);
    // Bare checkbox markers enter task mode. GFM requires item contents, so
    // verify the ordinary next keystroke produces a persistable task item.
    if (!list.textContent) view!.dispatch(view!.state.tr.insertText('继续写任务'));
    expect(source()).toContain(checked ? '[x]' : '[ ]');
    expect(new MarkdownDocument(source()).doc.firstChild!.firstChild!.attrs.checked).toBe(checked);
    expect(undo(view!.state, view!.dispatch)).toBe(true);
    expect(view!.state.doc.textContent).toBe(input);
  });
});

describe('块转换保留混合行内内容与嵌套结构', () => {
  it.each([
    ['## ', 'heading'],
    ['- ', 'bullet_list'],
    ['3. ', 'ordered_list'],
    ['> ', 'blockquote'],
    ['- [x] ', 'bullet_list'],
  ])('%s 保留已有格式、公式、图片与原文节点，同时转换新输入行内语法', (prefix, type) => {
    const strong = schema.marks.strong.create();
    const image = schema.nodes.image.create({ src: '/uploads/image.png', alt: '图' });
    const math = schema.nodes.inline_math.create({ latex: 'x^2' });
    const raw = schema.nodes.raw_inline.create({ source: '<custom />' });
    const existing = schema.text('已加粗', [strong]);
    const block = schema.nodes.paragraph.create(null, [
      schema.text(prefix),
      existing,
      math,
      image,
      raw,
      schema.text(' 与 **新粗体** 普通'),
    ]);
    editor(schema.nodes.doc.create(null, block));
    const before = view!.state.doc;
    enter();
    expect(view!.state.doc.firstChild!.type.name).toBe(type);
    const nodes: EditorNode[] = [];
    view!.state.doc.descendants((node) => {
      if (node.isInline) nodes.push(node);
    });
    for (const original of [existing, math, image, raw]) expect(nodes.some((node) => node.eq(original))).toBe(true);
    expect(nodes.some((node) => node.text === '新粗体' && strong.isInSet(node.marks))).toBe(true);
    expect(view!.state.doc.textContent).toContain(' 普通');
    expect(view!.state.storedMarks).toEqual([]);
    expect(undo(view!.state, view!.dispatch)).toBe(true);
    expect(view!.state.doc.eq(before)).toBe(true);
  });

  it('完成块快捷输入后继续键入普通文字，不继承新转换的加粗或代码mark', () => {
    editor('1. **第一项**');
    enter();
    view!.dispatch(view!.state.tr.insertText(' 后续'));
    expect(view!.state.doc.firstChild!.firstChild!.firstChild!.lastChild!.marks).toEqual([]);
    view!.destroy();
    view = null;
    editor('> 引用 `代码`');
    enter();
    view!.dispatch(view!.state.tr.insertText(' 后续'));
    expect(view!.state.doc.firstChild!.firstChild!.lastChild!.marks).toEqual([]);
    expect(source()).toContain('`代码` 后续');
  });

  it('引用内转换有序列表保留相邻块，已有列表内的第二段可转换嵌套任务', () => {
    const quoted = schema.nodes.doc.create(null, [
      schema.nodes.blockquote.create(null, [paragraph('既有引用'), paragraph('3. 子项')]),
      paragraph('后文'),
    ]);
    let position = 0;
    quoted.descendants((node, pos) => {
      if (node.textContent === '3. 子项' && node.type === schema.nodes.paragraph) position = pos + node.nodeSize - 1;
    });
    editor(quoted, position);
    enter();
    expect(view!.state.doc.firstChild!.firstChild!.textContent).toBe('既有引用');
    expect(view!.state.doc.firstChild!.child(1).type.name).toBe('ordered_list');
    expect(view!.state.doc.lastChild!.textContent).toBe('后文');
    undo(view!.state, view!.dispatch);
    expect(view!.state.doc.eq(quoted)).toBe(true);
    view!.destroy();
    view = null;
    const nested = schema.nodes.doc.create(
      null,
      schema.nodes.bullet_list.create(
        null,
        schema.nodes.list_item.create(null, [paragraph('父项'), paragraph('- [ ] 子任务')]),
      ),
    );
    editor(nested);
    enter();
    const parent = view!.state.doc.firstChild!.firstChild!;
    expect(parent.firstChild!.textContent).toBe('父项');
    expect(parent.child(1).type.name).toBe('bullet_list');
    expect(parent.child(1).firstChild!.attrs.checked).toBe(false);
    undo(view!.state, view!.dispatch);
    expect(view!.state.doc.eq(nested)).toBe(true);
  });

  it('保护代码前缀、原子节点前缀、无分隔符与不合法父级；IME不转换', () => {
    for (const content of [
      [schema.text('3. 字面', [schema.marks.code.create()])],
      [schema.nodes.inline_math.create({ latex: 'x' }), schema.text('3. 文字')],
      [schema.text('##'), schema.nodes.inline_math.create({ latex: 'x' })],
      [schema.text('3.'), schema.text('代码', [schema.marks.code.create()])],
    ]) {
      const doc = schema.nodes.doc.create(null, schema.nodes.paragraph.create(null, content));
      const state = EditorState.create({ schema, doc, selection: TextSelection.atEnd(doc) });
      expect(convertEnter(state)).toBeNull();
    }
    const cell = schema.nodes.doc.create(
      null,
      schema.nodes.table.create(
        null,
        schema.nodes.table_row.create(null, schema.nodes.table_cell.create(null, paragraph('3. 单元格'))),
      ),
    );
    expect(convertEnter(EditorState.create({ schema, doc: cell, selection: TextSelection.atEnd(cell) }))).toBeNull();
    const item = schema.nodes.doc.create(
      null,
      schema.nodes.bullet_list.create(null, schema.nodes.list_item.create(null, paragraph('> 首段仍须为paragraph'))),
    );
    expect(convertEnter(EditorState.create({ schema, doc: item, selection: TextSelection.atEnd(item) }))).toBeNull();
    editor('3. 组合输入');
    enter({ isComposing: true });
    expect(view!.state.doc.firstChild!.type.name).toBe('paragraph');
    expect(view!.state.doc.textContent).toBe('3. 组合输入');
  });

  it('闭合混合行内表达式交给共享转换，不将后文全部标记；未闭合前缀保持连续输入模式', () => {
    editor('**粗体** 普通文字');
    enter();
    expect(view!.state.doc.firstChild!.lastChild!.marks).toEqual([]);
    expect(source()).toBe('**粗体** 普通文字');
    view!.destroy();
    view = null;
    editor('**未闭合');
    enter();
    view!.dispatch(view!.state.tr.insertText('继续'));
    expect(view!.state.doc.firstChild!.lastChild!.marks.map((mark) => mark.type.name)).toContain('strong');
    expect(view!.state.doc.textContent).toBe('未闭合继续');
  });
});
