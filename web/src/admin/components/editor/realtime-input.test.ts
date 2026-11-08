// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EditorState, TextSelection } from 'prosemirror-state';
import { EditorView } from 'prosemirror-view';
import { redo, undo } from 'prosemirror-history';
import type { Node as EditorNode } from 'prosemirror-model';
import { editorSchema as schema } from './schema';
import { editorPlugins } from './commands';
import { MarkdownDocument } from './codec';
import { quickInputPlugin } from './quick-input';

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

function editor(doc = schema.nodes.doc.create(null, schema.nodes.paragraph.create()), enabled = () => true) {
  view = new EditorView(document.getElementById('editor')!, {
    state: EditorState.create({
      schema,
      doc,
      selection: TextSelection.atEnd(doc),
      plugins: [quickInputPlugin(enabled), ...editorPlugins()],
    }),
  });
  return view;
}
function insert(text: string) {
  const { from, to } = view!.state.selection;
  const fallback = () => view!.state.tr.insertText(text, from, to);
  const handled = view!.someProp('handleTextInput', (handle) => handle(view!, from, to, text, fallback));
  if (!handled) view!.dispatch(fallback());
}
function type(text: string) {
  for (const char of text) insert(char);
}
function paste(text: string) {
  view!.dispatch(view!.state.tr.insertText(text).setMeta('uiEvent', 'paste'));
}
function source() {
  return new MarkdownDocument('').serialize(view!.state.doc);
}
function marked(mark: string) {
  const result: string[] = [];
  view!.state.doc.descendants((node) => {
    if (node.isText && node.marks.some((entry) => entry.type.name === mark)) result.push(node.text!);
  });
  return result.join('');
}
function atom(name: string): EditorNode | null {
  let result: EditorNode | null = null;
  view!.state.doc.descendants((node) => {
    if (node.type.name === name) result = node;
  });
  return result;
}

describe('行内空格确认与保护边界', () => {
  it('逐字识别原始输入与 NBSP，后续普通输入不延续新格式', () => {
    editor();
    type('test `test` *test* -test-\u00a0后面');
    expect(view!.state.doc.textContent).toBe('test test test test\u00a0后面');
    expect(marked('code')).toBe('test');
    expect(marked('em')).toBe('test');
    expect(marked('strike')).toBe('test');
    expect(view!.state.doc.lastChild!.lastChild!.marks).toEqual([]);
    expect(source()).toContain('~~test~~');
  });

  it.each(['**', '***', '__', '___'])('%s 的部分关闭符号不提前吞掉 opening run', (delimiter) => {
    editor();
    type(`${delimiter}body${delimiter.slice(1)}`);
    expect(view!.state.doc.textContent).toBe(`${delimiter}body${delimiter.slice(1)}`);
    expect(marked('strong')).toBe('');
    expect(marked('em')).toBe('');
    insert(delimiter[0]);
    expect(marked('strong')).toBe('');
    insert(' ');
    expect(view!.state.doc.textContent).toBe('body ');
    expect(marked('strong')).toBe('body');
    expect(marked('em')).toBe(delimiter.length === 3 ? 'body' : '');
  });

  it.each(['``', '```'])('完整 %s 包裹内部单反引号、公式与其他语法，未关闭前全部保持字面', (delimiter) => {
    const body = '*literal* `tick` ==raw== -raw- $a*b*c$ [link](/a/) <color=red>red</color>';
    editor();
    type(delimiter + body + delimiter.slice(1));
    expect(marked('em')).toBe('');
    expect(atom('inline_math')).toBeNull();
    expect(marked('link')).toBe('');
    expect(marked('color')).toBe('');
    expect(marked('code')).toBe('');
    insert('`');
    expect(marked('code')).toBe('');
    insert(' ');
    expect(marked('code')).toBe(body);
    expect(view!.state.doc.textContent).toBe(body + ' ');
    expect(atom('inline_math')).toBeNull();
    insert('plain');
    expect(marked('code')).toBe(body);
  });

  it('未闭合与闭合公式内部的格式符号不变，最终 latex 保真', () => {
    editor();
    type('$a*b*c + ==raw== -raw-');
    expect(marked('em')).toBe('');
    expect(marked('highlight')).toBe('');
    expect(marked('strike')).toBe('');
    insert('$');
    expect(atom('inline_math')).toBeNull();
    insert(' ');
    expect(atom('inline_math')!.attrs.latex).toBe('a*b*c + ==raw== -raw-');
    expect(source()).toContain('$a*b*c + ==raw== -raw-$');
  });

  it.each(['foo-bar-baz', '2026-10-05', 'https://example.com/a-b-c', '\\-literal-', '\\**literal**', '\\`literal`'])(
    '普通词、日期、URL 与转义 %s 保留字面',
    (text) => {
      editor();
      type(text + '\u00a0');
      expect(view!.state.doc.textContent).toBe(text + '\u00a0');
      expect(marked('em') + marked('strong') + marked('strike') + marked('code')).toBe('');
    },
  );

  it('单横线支持中文标点边界，词内横线不误转换', () => {
    editor();
    type('正文，-中文- ，foo-bar-baz 与 --删除-- ');
    expect(marked('strike')).toBe('中文删除');
    expect(view!.state.doc.textContent).toBe('正文，中文 ，foo-bar-baz 与 删除 ');
  });

  it('已有转义字面载入后在其它位置输入，不重新格式化已失去反斜杠的模型文本', () => {
    const codec = new MarkdownDocument('\\*literal* before');
    editor(codec.doc);
    type(' after');
    expect(view!.state.doc.textContent).toBe('*literal* before after');
    expect(marked('em')).toBe('');
    expect(source()).toContain('\\*literal');
  });
});

describe('事务、结构与输入生命周期', () => {
  it('中间插入只删新表达式的符号，未变图片和段落前部 bookmark 正确映射', () => {
    const image = schema.nodes.image.create({ src: '/old.png', alt: '保留' });
    const math = schema.nodes.inline_math.create({ latex: 'x^2' });
    const link = schema.marks.link.create({ href: '/old/' });
    const doc = schema.nodes.doc.create(
      null,
      schema.nodes.paragraph.create(null, [schema.text('before ', [link]), image, math, schema.text(' after')]),
    );
    editor(doc);
    const untouched = TextSelection.create(doc, 3).getBookmark();
    let mapped = untouched;
    view!.setProps({
      dispatchTransaction(tr) {
        const applied = view!.state.applyTransaction(tr);
        for (const transaction of applied.transactions) mapped = mapped.map(transaction.mapping);
        view!.updateState(applied.state);
      },
    });
    view!.dispatch(view!.state.tr.setSelection(TextSelection.create(doc, 10)));
    type('*middle* ');
    expect(mapped.resolve(view!.state.doc).from).toBe(3);
    expect(atom('image')!.eq(image)).toBe(true);
    expect(atom('inline_math')!.eq(math)).toBe(true);
    expect(marked('link')).toBe('before ');
    expect(marked('em')).toBe('middle');
    insert('plain');
    expect(view!.state.doc.textContent).toBe('before middle plain after');
    expect(view!.state.selection.$from.parentOffset).toBe(21);
  });

  it.each(['heading', 'bullet_list', 'ordered_list', 'blockquote'])(
    '在 %s 中仅转换相应文本块，保留邻居原文与块属性',
    (kind) => {
      const paragraph = schema.nodes.paragraph.create();
      const target =
        kind === 'heading'
          ? schema.nodes.heading.create({ level: 3 })
          : kind === 'blockquote'
            ? schema.nodes.blockquote.create(null, paragraph)
            : schema.nodes[kind].create(
                kind === 'ordered_list' ? { start: 3 } : null,
                schema.nodes.list_item.create(null, paragraph),
              );
      const sibling = schema.nodes.paragraph.create(null, schema.text('**untouched**'));
      editor(schema.nodes.doc.create(null, [target, sibling]));
      let pos = 0;
      view!.state.doc.descendants((node, offset) => {
        if (node.isTextblock && !pos) pos = offset + 1;
      });
      view!.dispatch(view!.state.tr.setSelection(TextSelection.create(view!.state.doc, pos)));
      type('**new** ');
      expect(view!.state.doc.firstChild!.type.name).toBe(kind);
      expect(view!.state.doc.firstChild!.attrs).toEqual(target.attrs);
      expect(view!.state.doc.lastChild!.eq(sibling)).toBe(true);
      expect(marked('strong')).toBe('new');
    },
  );

  it('粘贴整组格式是一项格式转换，撤销恢复字面且不会立即再转换，重做恢复 marks', () => {
    const text = '*italic* **bold** ==high== -strike- `code`';
    editor();
    paste(text);
    expect(marked('em')).toBe('italic');
    expect(marked('code')).toBe('code');
    const formatted = view!.state.doc;
    expect(undo(view!.state, view!.dispatch)).toBe(true);
    expect(view!.state.doc.textContent).toBe(text);
    expect(marked('em')).toBe('');
    expect(redo(view!.state, view!.dispatch)).toBe(true);
    expect(view!.state.doc.eq(formatted)).toBe(true);
  });

  it('撤销后的普通空格不会重新应用字面表达式', () => {
    editor();
    type('**literal** ');
    undo(view!.state, view!.dispatch);
    insert('\u00a0');
    expect(view!.state.doc.textContent).toBe('**literal** \u00a0');
    expect(marked('strong')).toBe('');
  });

  it('输入法组合不转换，compositionend带确认空格时提交格式事务', async () => {
    editor();
    view!.dom.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
    view!.dispatch(view!.state.tr.insertText('*中文* ').setMeta('composition', 1));
    expect(marked('em')).toBe('');
    view!.dom.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true }));
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(marked('em')).toBe('中文');
    expect(source()).toContain('*中文*');
  });

  it('禁用或 code/raw 块不进行实时转换', () => {
    editor(undefined, () => false);
    type('*literal*');
    expect(marked('em')).toBe('');
    view!.destroy();
    const code = schema.nodes.code_block.create({ language: 'md' });
    editor(schema.nodes.doc.create(null, code));
    type('*literal*');
    expect(view!.state.doc.textContent).toBe('*literal*');
    expect(marked('em')).toBe('');
    view!.destroy();
    const raw = schema.nodes.raw_block.create({ source: '**literal**', kind: 'unknown' });
    editor(schema.nodes.doc.create(null, [raw, schema.nodes.paragraph.create()]));
    type(' ordinary');
    expect(view!.state.doc.firstChild!.eq(raw)).toBe(true);
  });

  it('已有 code mark 与公式 atom 都保持字面，普通文字的新格式仍转换', () => {
    const code = schema.text('**literal**', [schema.marks.code.create()]);
    const math = schema.nodes.inline_math.create({ latex: 'a*b*c' });
    editor(schema.nodes.doc.create(null, schema.nodes.paragraph.create(null, [code, math, schema.text(' ')])));
    type('==new== ');
    expect(marked('code')).toBe('**literal**');
    expect(marked('highlight')).toBe('new');
    expect(atom('inline_math')!.attrs.latex).toBe('a*b*c');
  });
});
