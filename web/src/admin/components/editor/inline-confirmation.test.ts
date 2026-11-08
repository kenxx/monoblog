import { describe, expect, it } from 'vitest';
import { EditorState, TextSelection } from 'prosemirror-state';
import { redo, undo } from 'prosemirror-history';
import type { Node as EditorNode } from 'prosemirror-model';
import { editorSchema as schema } from './schema';
import { editorPlugins } from './commands';
import { MarkdownDocument } from './codec';
import { convertConfirmedInline, convertTypedInline } from './inline-convert';
import type { InlineInputRange } from './inline-convert';

function editor(content: string | EditorNode[] = '', type = 'paragraph') {
  const children = typeof content === 'string' ? (content ? schema.text(content) : null) : content;
  const node = schema.nodes[type].create(type === 'heading' ? { level: 3 } : null, children);
  const doc = schema.nodes.doc.create(null, node);
  return EditorState.create({ schema, doc, selection: TextSelection.atEnd(doc), plugins: editorPlugins() });
}
function marks(state: EditorState, name: string) {
  const result: string[] = [];
  state.doc.descendants((node) => {
    if (node.isText && node.marks.some((mark) => mark.type.name === name)) result.push(node.text!);
  });
  return result.join('');
}
function atom(state: EditorState, type: string): EditorNode | null {
  let result: EditorNode | null = null;
  state.doc.descendants((node) => {
    if (node.type.name === type) result = node;
  });
  return result;
}
function confirm(input: string, type = 'paragraph') {
  const state = editor(input, type);
  const tr = convertConfirmedInline(state, [{ from: 1, to: state.selection.from }]);
  expect(tr).not.toBeNull();
  return state.applyTransaction(tr!).state;
}
function source(state: EditorState) {
  return new MarkdownDocument('').serialize(state.doc);
}

describe('用空格确认当前刚输入的行内语法', () => {
  it.each([
    ['*italic*', 'em', 'italic'],
    ['_italic_', 'em', 'italic'],
    ['**two words**', 'strong', 'two words'],
    ['__two words__', 'strong', 'two words'],
    ['***both***', 'strong', 'both'],
    ['~~deleted~~', 'strike', 'deleted'],
    ['~deleted~', 'strike', 'deleted'],
    ['-deleted-', 'strike', 'deleted'],
    ['--deleted--', 'strike', 'deleted'],
    ['==highlight==', 'highlight', 'highlight'],
    ['`two words`', 'code', 'two words'],
    ['`` a`b ``', 'code', 'a`b'],
  ])('%s 等新增空格再转换，保留空格和尾部光标', (expression, name, body) => {
    const before = editor(expression);
    expect(convertConfirmedInline(before, [{ from: 1, to: before.selection.from }])).toBeNull();
    const state = confirm(expression + ' ');
    expect(marks(state, name)).toBe(body);
    expect(state.doc.textContent).toBe(body + ' ');
    expect(state.selection.$from.parentOffset).toBe(state.doc.firstChild!.content.size);
    expect(state.doc.firstChild!.lastChild!.marks).toEqual([]);
    expect(state.storedMarks).toEqual([]);
  });

  it('NBSP 与普通空格确认相同，保留原来的 NBSP', () => {
    const state = confirm('*中文*\u00a0');
    expect(marks(state, 'em')).toBe('中文');
    expect(state.doc.textContent).toBe('中文\u00a0');
    expect(state.selection.from).toBe(4);
  });

  it('只确认紧邻空格前的最后一个表达式，不格式化之前的载入字面', () => {
    const state = editor('*old literal* and **fresh** ');
    const freshFrom = state.doc.textContent.indexOf('**fresh**') + 1;
    const tr = convertConfirmedInline(state, [{ from: freshFrom, to: state.selection.from }])!;
    const next = state.applyTransaction(tr).state;
    expect(next.doc.textContent).toBe('*old literal* and fresh ');
    expect(marks(next, 'strong')).toBe('fresh');
    expect(marks(next, 'em')).toBe('');
  });

  it.each(['*literal* ', '**literal** ', '`literal` ', '[literal](/old/) ', '$x^2$ ', '<color=red>literal</color> '])(
    '仅在已载入 %s 后增加普通空格，不能冒充 fresh delimiter',
    (content) => {
      const state = editor(content);
      expect(convertConfirmedInline(state, [{ from: state.selection.from - 1, to: state.selection.from }])).toBeNull();
    },
  );

  it('载入转义字面失去反斜杠后，只输入空格也不重新解释', () => {
    const doc = new MarkdownDocument('\\*literal\\*').doc;
    let state = EditorState.create({ schema, doc, selection: TextSelection.atEnd(doc), plugins: editorPlugins() });
    const from = state.selection.from;
    state = state.applyTransaction(state.tr.insertText(' ')).state;
    expect(state.doc.textContent).toBe('*literal* ');
    expect(convertConfirmedInline(state, [{ from, to: from + 1 }])).toBeNull();
    expect(marks(state, 'em')).toBe('');
  });

  it.each([
    '**partial* ',
    '***partial** ',
    '``a`b` ',
    '\\*escaped* ',
    'foo-bar-baz ',
    '2026-10-05 ',
    '*closed* ordinary ',
  ])('不将 %s 的部分 delimiter、转义、普通文字或更早表达式确认', (content) => {
    const state = editor(content);
    expect(convertConfirmedInline(state, [{ from: 1, to: state.selection.from }])).toBeNull();
  });

  it('闭合嵌套格式一起转换，不将外层最后一个关闭字符误作单重斜体', () => {
    const state = confirm('**bold *inside* ==highlight==** ');
    expect(marks(state, 'strong')).toBe('bold inside highlight');
    expect(marks(state, 'em')).toBe('inside');
    expect(marks(state, 'highlight')).toBe('highlight');
    expect(state.doc.textContent).toBe('bold inside highlight ');
  });

  it('链接和颜色只在外层确认后应用，同时保留内部真实 marks', () => {
    const link = confirm('[**label**](https://example.com "title") ');
    expect(marks(link, 'link')).toBe('label');
    expect(marks(link, 'strong')).toBe('label');
    expect(source(link)).toContain('[**label**](https://example.com "title")');
    expect(new MarkdownDocument(source(link)).doc.textContent).toBe('label ');
    const color = confirm('<color=red>*red*</color> ');
    expect(marks(color, 'color')).toBe('red');
    expect(marks(color, 'em')).toBe('red');
    expect(color.doc.textContent).toBe('red ');
  });

  it('图片与数学变 atom，原始标题/alt/latex 和确认空格保真', () => {
    const image = confirm('![*alt*](/uploads/image.png "title") ');
    expect(atom(image, 'image')!.attrs).toEqual({ src: '/uploads/image.png', alt: 'alt', title: 'title' });
    expect(image.doc.textContent).toBe(' ');
    const math = confirm('$a*b*c + ==raw== -raw-$ ');
    expect(atom(math, 'inline_math')!.attrs.latex).toBe('a*b*c + ==raw== -raw-');
    expect(math.doc.textContent).toBe(' ');
    expect(marks(math, 'em')).toBe('');
    expect(source(math)).toContain('$a*b*c + ==raw== -raw-$');
    expect(new MarkdownDocument(source(math)).doc.lastChild!.lastChild!.text).toBe(' ');
  });

  it('多反引号未闭合时，其内部刚闭合的 math/link/color 不作为确认候选', () => {
    for (const literal of ['$a+b$', '[link](/a/)', '<color=red>red</color>', '*literal*']) {
      const state = editor('``code ' + literal + ' ');
      expect(convertConfirmedInline(state, [{ from: 1, to: state.selection.from }])).toBeNull();
    }
  });

  it('新颜色关闭标签不能重解释内部载入后失去反斜杠的 escaped literal', () => {
    const doc = new MarkdownDocument('<color=red>\\*literal\\*').doc;
    let state = EditorState.create({ schema, doc, selection: TextSelection.atEnd(doc), plugins: editorPlugins() });
    const from = state.selection.from;
    state = state.applyTransaction(state.tr.insertText('</color> ')).state;
    const next = state.applyTransaction(convertConfirmedInline(state, [{ from, to: state.selection.from }])!).state;
    expect(marks(next, 'color')).toBe('*literal*');
    expect(marks(next, 'em')).toBe('');
    expect(next.doc.textContent).toBe('*literal* ');
  });
});

describe('确认事务的选区、结构与历史', () => {
  it('段落中间确认只改变新表达式，保留后文并把光标放在原空格后', () => {
    const state = editor('before *middle* after');
    const to = 'before *middle* '.length + 1;
    const selected = state.applyTransaction(state.tr.setSelection(TextSelection.create(state.doc, to))).state;
    const tr = convertConfirmedInline(selected, [{ from: 8, to }])!;
    const next = selected.applyTransaction(tr).state;
    expect(next.doc.textContent).toBe('before middle after');
    expect(marks(next, 'em')).toBe('middle');
    expect(next.selection.from).toBe('before middle '.length + 1);
    const typed = next.applyTransaction(next.tr.insertText('plain ')).state;
    expect(typed.doc.textContent).toBe('before middle plain after');
    expect(marks(typed, 'em')).toBe('middle');
  });

  it('保留已有颜色、图片与公式，granular mapping 不删除未触碰 bookmark', () => {
    const image = schema.nodes.image.create({ src: '/old.png', alt: 'old' });
    const math = schema.nodes.inline_math.create({ latex: 'a+b' });
    const color = schema.marks.color.create({ color: 'red' });
    const state = editor([schema.text('old ', [color]), image, math, schema.text(' **new** ')]);
    const bookmark = TextSelection.create(state.doc, 3).getBookmark();
    const tr = convertConfirmedInline(state, [{ from: 8, to: state.selection.from }])!;
    const next = state.applyTransaction(tr).state;
    expect(bookmark.map(tr.mapping).resolve(next.doc).from).toBe(3);
    expect(atom(next, 'image')!.eq(image)).toBe(true);
    expect(atom(next, 'inline_math')!.eq(math)).toBe(true);
    expect(marks(next, 'color')).toBe('old ');
    expect(marks(next, 'strong')).toBe('new');
  });

  it.each(['heading', 'bullet_list', 'ordered_list', 'blockquote'])('保持 %s 的块结构与属性', (kind) => {
    const paragraph = schema.nodes.paragraph.create(null, schema.text('*new* '));
    const node =
      kind === 'heading'
        ? schema.nodes.heading.create({ level: 3 }, paragraph.content)
        : kind === 'blockquote'
          ? schema.nodes.blockquote.create(null, paragraph)
          : schema.nodes[kind].create(
              kind === 'ordered_list' ? { start: 3 } : null,
              schema.nodes.list_item.create(null, paragraph),
            );
    const doc = schema.nodes.doc.create(null, node);
    const state = EditorState.create({ schema, doc, selection: TextSelection.atEnd(doc) });
    const from = state.selection.$from.start();
    const next = state.apply(convertConfirmedInline(state, [{ from, to: state.selection.from }])!);
    expect(next.doc.firstChild!.type.name).toBe(kind);
    expect(next.doc.firstChild!.attrs).toEqual(node.attrs);
    expect(marks(next, 'em')).toBe('new');
  });

  it('选区、代码块与既有 code mark 都不确认，不能伪造未新增的空格', () => {
    const state = editor('*literal* ');
    const ranges: InlineInputRange[] = [{ from: 1, to: state.selection.from }];
    const selected = state.apply(state.tr.setSelection(TextSelection.create(state.doc, 2, state.selection.from)));
    expect(convertConfirmedInline(selected, ranges)).toBeNull();
    expect(convertConfirmedInline(state, [{ from: 1, to: state.selection.from - 1 }])).toBeNull();
    expect(convertConfirmedInline(editor('*literal* ', 'code_block'), ranges)).toBeNull();
    const marked = editor([schema.text('*literal* ', [schema.marks.code.create()])]);
    expect(convertConfirmedInline(marked, ranges)).toBeNull();
  });

  it('单步撤销恢复完整 marker+确认空格，重做保真，普通输入不延续新 mark', () => {
    const original = editor('**literal** ');
    const tr = convertConfirmedInline(original, [{ from: 1, to: original.selection.from }])!;
    let state = original.applyTransaction(tr).state;
    const formatted = state.doc;
    expect(
      undo(state, (undoTr) => {
        state = state.applyTransaction(undoTr).state;
      }),
    ).toBe(true);
    expect(state.doc.textContent).toBe('**literal** ');
    expect(marks(state, 'strong')).toBe('');
    expect(convertConfirmedInline(state, [{ from: state.selection.from - 1, to: state.selection.from }])).toBeNull();
    expect(
      redo(state, (redoTr) => {
        state = state.applyTransaction(redoTr).state;
      }),
    ).toBe(true);
    expect(state.doc.eq(formatted)).toBe(true);
    state = state.applyTransaction(state.tr.insertText('plain')).state;
    expect(state.doc.textContent).toBe('literal plain');
    expect(marks(state, 'strong')).toBe('literal');
  });

  it('整段粘贴仍走既有即时转换，不要求末尾确认空格', () => {
    const state = editor('*one* **two** $a+b$ <color=red>red</color>');
    const next = state.apply(convertTypedInline(state, [{ from: 1, to: state.selection.from }])!);
    expect(marks(next, 'em')).toBe('one');
    expect(marks(next, 'strong')).toBe('two');
    expect(atom(next, 'inline_math')!.attrs.latex).toBe('a+b');
    expect(marks(next, 'color')).toBe('red');
  });
});
