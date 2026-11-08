import { describe, expect, it } from 'vitest';
import { Fragment } from 'prosemirror-model';
import type { Node as EditorNode } from 'prosemirror-model';
import { EditorState, NodeSelection, TextSelection } from 'prosemirror-state';
import { history, redo, undo } from 'prosemirror-history';
import { MarkdownDocument } from './codec';
import { editorSchema as schema } from './schema';
import { convertInline, inlineContent } from './inline-convert';

function state(content: string | EditorNode[], block = 'paragraph'): EditorState {
  const children = typeof content === 'string' ? (content ? [schema.text(content)] : []) : content;
  const node = schema.nodes[block].create(block === 'heading' ? { level: 3 } : null, children);
  const doc = schema.nodes.doc.create(null, node);
  return EditorState.create({ schema, doc, selection: TextSelection.atEnd(doc), plugins: [history()] });
}
function convert(current: EditorState): EditorState {
  const tr = convertInline(current);
  expect(tr).not.toBeNull();
  return current.apply(tr!);
}
function marks(current: EditorState, text: string): string[] {
  let result: string[] = [];
  current.doc.descendants((node) => {
    if (node.isText && node.text?.includes(text)) result = node.marks.map((mark) => mark.type.name);
  });
  return result;
}
function source(current: EditorState): string {
  return new MarkdownDocument('').serialize(current.doc);
}

describe('已闭合的行内快捷格式', () => {
  it('一次转换中文标点混排的粗体、删除、代码与斜体，普通单连字符保持原文', () => {
    const input = '各种**测试1**，~~测试2~~，`测试3`，-测试4-，*测试5*';
    const next = convert(state(input));
    expect(next.doc.textContent).toBe('各种测试1，测试2，测试3，-测试4-，测试5');
    expect(marks(next, '测试1')).toContain('strong');
    expect(marks(next, '测试2')).toContain('strike');
    expect(marks(next, '测试3')).toEqual(['code']);
    expect(marks(next, '测试4')).toEqual([]);
    expect(marks(next, '测试5')).toContain('em');
    expect(next.selection.empty).toBe(true);
    expect(next.selection.$from.parentOffset).toBe(next.doc.firstChild!.content.size);
  });

  it('正文任意位置的高亮与双连字符别名使用真实 marks，保存别名为标准删除语法', () => {
    const next = convert(state('之前 ==重点==，--删除--，之后'));
    expect(next.doc.textContent).toBe('之前 重点，删除，之后');
    expect(marks(next, '重点')).toEqual(['highlight']);
    expect(marks(next, '删除')).toEqual(['strike']);
    expect(source(next)).toBe('之前 ==重点==，~~删除~~，之后');
  });

  it('单波浪线沿用 GFM 删除线规则，保存为双波浪线且可重新载入', () => {
    const next = convert(state('前 ~删除~ 后'));
    expect(next.doc.textContent).toBe('前 删除 后');
    expect(marks(next, '删除')).toEqual(['strike']);
    expect(source(next)).toBe('前 ~~删除~~ 后');
    expect(marks(EditorState.create({ schema, doc: new MarkdownDocument(source(next)).doc }), '删除')).toEqual([
      'strike',
    ]);
  });

  it('嵌套格式保留外层与内层，别名里面的粗体仍能转换', () => {
    const next = convert(state('前 **粗体 *斜体* 与 ==高亮 ~~删除~~==**，--别名 **嵌套**-- 后'));
    expect(next.doc.textContent).toBe('前 粗体 斜体 与 高亮 删除，别名 嵌套 后');
    expect(marks(next, '斜体')).toEqual(['strong', 'em']);
    expect(marks(next, '高亮')).toEqual(['strong', 'highlight']);
    expect(marks(next, '删除')).toEqual(['strong', 'strike', 'highlight']);
    expect(marks(next, '嵌套')).toEqual(['strong', 'strike']);
  });

  it.each([
    '',
    '普通文字和 a-b-c',
    'foo--bar--baz',
    '---',
    '==未闭合',
    '**未闭合',
    '~~未闭合',
    '*未闭合',
    '`未闭合',
    '--未闭合',
    '-删除-',
    '\\~字面~',
    '\\**literal**',
    '\\--字面--',
    '\\==字面==',
    '\\`字面`',
  ])('没有有效闭合格式时 %s 不创建等价事务或吞掉正常 Enter', (input) => {
    const current = state(input);
    expect(inlineContent(current.doc.firstChild!.content)).toBe(current.doc.firstChild!.content);
    expect(convertInline(current)).toBeNull();
  });

  it('转义符号和未知原文保持字面，同时仍能转换其余有效格式', () => {
    const next = convert(state('\\**字面**，\\==原文==，<custom data="--raw--">，**真实**'));
    expect(next.doc.textContent).toBe('\\**字面**，\\==原文==，<custom data="--raw--">，真实');
    expect(marks(next, '字面')).toEqual([]);
    expect(marks(next, '原文')).toEqual([]);
    expect(marks(next, '--raw--')).toEqual([]);
    expect(marks(next, '真实')).toEqual(['strong']);
  });

  it('偶数反斜杠不误作转义，后面的闭合粗体仍转换', () => {
    const next = convert(state('\\\\**粗体**'));
    expect(next.doc.textContent).toBe('\\\\粗体');
    expect(marks(next, '粗体')).toEqual(['strong']);
  });

  it('代码内的反斜杠和 Markdown 均为字面，不递归解析', () => {
    const next = convert(state('代码 `C:\\tmp\\**代码** --literal-- ==raw==`，*斜体*'));
    expect(next.doc.textContent).toBe('代码 C:\\tmp\\**代码** --literal-- ==raw==，斜体');
    expect(marks(next, 'C:\\tmp\\**代码** --literal-- ==raw==')).toEqual(['code']);
    expect(marks(next, '斜体')).toEqual(['em']);
    expect(source(next)).toContain('`C:\\tmp\\**代码** --literal-- ==raw==`');
  });

  it('双反引号包含单反引号并遵守代码两端空格规则', () => {
    const next = convert(state('前 `` a`b `` 后'));
    expect(next.doc.textContent).toBe('前 a`b 后');
    expect(marks(next, 'a`b')).toEqual(['code']);
  });

  it('代码里的换行按 Markdown 规则变为空格，首尾 CRLF 不留下多余空格', () => {
    const next = convert(state('前 `\r\n代码\r\n内容\r\n` 后'));
    expect(next.doc.textContent).toBe('前 代码 内容 后');
    expect(marks(next, '代码 内容')).toEqual(['code']);
  });

  it('链接目的地址里的别名和代码不变，链接标签内的明确格式可转换', () => {
    const next = convert(state('[*说明*](/a--b--c "原始地址") 和 `/a--b`，--删除--'));
    expect(next.doc.textContent).toBe('[说明](/a--b--c "原始地址") 和 /a--b，删除');
    expect(marks(next, '说明')).toEqual(['em']);
    expect(marks(next, '/a--b--c')).toEqual([]);
    expect(marks(next, '/a--b')).toEqual(['code']);
  });

  it.each(['<https://a/--url--/>', 'https://a/--url--/'])(
    '外层删除别名包含自动链接 %s 时 URL 中的双连字符不抢配对',
    (url) => {
      const next = convert(state(`--one ${url} two--`));
      expect(next.doc.textContent).toBe(`one ${url} two`);
      expect(marks(next, '--url--')).toEqual(['strike']);
    },
  );
});

describe('保留编辑器中的既有结构', () => {
  it('跨多个文本节点转换时保留已有链接、颜色和粗体属性', () => {
    const link = schema.marks.link.create({ href: '/original/', title: '原链接' });
    const color = schema.marks.color.create({ color: 'red' });
    const strong = schema.marks.strong.create();
    const next = convert(
      state([schema.text('**跨', [link]), schema.text('节点', [color]), schema.text('**，*斜体*', [strong])]),
    );
    expect(next.doc.textContent).toBe('跨节点，斜体');
    expect(marks(next, '跨')).toEqual(['strong', 'link']);
    expect(next.doc.firstChild!.firstChild!.marks.find((mark) => mark.type.name === 'link')!.attrs).toEqual({
      href: '/original/',
      title: '原链接',
    });
    expect(marks(next, '节点')).toEqual(['strong', 'color']);
    expect(marks(next, '斜体')).toEqual(['strong', 'em']);
    expect(next.doc.firstChild!.child(1).marks.find((mark) => mark.type.name === 'color')!.attrs.color).toBe('red');
  });

  it('保留图片、数学与未知原文 atom 的内容和相对位置，不解析它们内部的符号', () => {
    const image = schema.nodes.image.create({ src: '/photo.png', alt: '**图片原文**', title: '图片' });
    const math = schema.nodes.inline_math.create({ latex: 'a--b' });
    const raw = schema.nodes.raw_inline.create({ source: '<unknown>**不改**</unknown>' });
    const next = convert(state([schema.text('**开头 '), image, math, raw, schema.text(' 末尾**')]));
    const atoms: EditorNode[] = [];
    next.doc.descendants((node) => {
      if (node.isInline && !node.isText) atoms.push(node);
    });
    expect(atoms.map((node) => node.type.name)).toEqual(['image', 'inline_math', 'raw_inline']);
    expect(atoms.map((node) => node.attrs)).toEqual([image.attrs, math.attrs, raw.attrs]);
    expect(atoms.every((node) => node.marks.some((mark) => mark.type.name === 'strong'))).toBe(true);
    expect(next.doc.textContent).toBe('开头  末尾');
  });

  it('已有代码 mark 的内容不再转换，外面的新格式仍生效', () => {
    const code = schema.text('**字面** --literal-- ==raw==', [schema.marks.code.create()]);
    const next = convert(state([code, schema.text(' 和 ==高亮==')]));
    expect(next.doc.firstChild!.firstChild!.eq(code)).toBe(true);
    expect(marks(next, '高亮')).toEqual(['highlight']);
  });

  it.each(['heading', 'bullet_list', 'ordered_list', 'blockquote'])(
    '在 %s 中保留块结构及相邻段落，只转换当前文本块',
    (kind) => {
      const inner = schema.nodes.paragraph.create(null, schema.text('前 **粗体** 后'));
      const target =
        kind === 'heading'
          ? schema.nodes.heading.create({ level: 2 }, inner.content)
          : kind === 'blockquote'
            ? schema.nodes.blockquote.create(null, inner)
            : schema.nodes[kind].create(
                kind === 'ordered_list' ? { start: 3 } : null,
                schema.nodes.list_item.create({ checked: null }, inner),
              );
      const sibling = schema.nodes.paragraph.create(null, schema.text('**相邻原文**'));
      const doc = schema.nodes.doc.create(null, [target, sibling]);
      let end = 0;
      doc.descendants((node, pos) => {
        if (node.isTextblock && !end) end = pos + 1 + node.content.size;
      });
      const current = EditorState.create({ schema, doc, selection: TextSelection.create(doc, end) });
      const next = convert(current);
      expect(next.doc.firstChild!.type.name).toBe(kind);
      expect(next.doc.firstChild!.attrs).toEqual(target.attrs);
      expect(next.doc.lastChild).toBe(sibling);
      expect(marks(next, '粗体')).toEqual(['strong']);
      expect(next.selection.$from.parent.type.name).toBe(kind === 'heading' ? 'heading' : 'paragraph');
    },
  );

  it('光标不在末尾或存在选区时不转换', () => {
    const current = state('**粗体** 后');
    const mid = current.apply(current.tr.setSelection(TextSelection.create(current.doc, 4)));
    expect(convertInline(mid)).toBeNull();
    const selected = current.apply(
      current.tr.setSelection(TextSelection.create(current.doc, 1, current.doc.content.size - 1)),
    );
    expect(convertInline(selected)).toBeNull();
  });

  it('代码块与原文节点不处理快捷语法', () => {
    expect(convertInline(state('**代码** ==字面==', 'code_block'))).toBeNull();
    const raw = schema.nodes.raw_block.create({ source: '**未知原文**', kind: '原文' });
    const doc = schema.nodes.doc.create(null, raw);
    const current = EditorState.create({ schema, doc, selection: NodeSelection.create(doc, 0) });
    expect(convertInline(current)).toBeNull();
    expect(current.doc.firstChild).toBe(raw);
  });

  it('单次撤销恢复全部字面符号，重做恢复 marks，完成后的普通输入不延续格式', () => {
    const input = '前 **粗体** 和 `代码`';
    let current = convert(state(input));
    const formatted = current.doc;
    expect(current.storedMarks).toEqual([]);
    expect(
      undo(current, (tr) => {
        current = current.apply(tr);
      }),
    ).toBe(true);
    expect(current.doc.textContent).toBe(input);
    expect(current.doc.firstChild!.firstChild!.marks).toEqual([]);
    expect(
      redo(current, (tr) => {
        current = current.apply(tr);
      }),
    ).toBe(true);
    expect(current.doc.eq(formatted)).toBe(true);
    // Check normal input immediately after conversion, before undo restores its own selection state.
    current = convert(state(input));
    current = current.apply(current.tr.insertText(' 后续输入'));
    expect(marks(current, '后续输入')).toEqual([]);
    expect(marks(current, '代码')).toEqual(['code']);
    expect(current.selection.$from.parentOffset).toBe(current.doc.firstChild!.content.size);
  });

  it('块快捷复用的 Fragment 转换无需替换已有图片和段外数据', () => {
    const image = schema.nodes.image.create({ src: '/original.png', alt: '保留' });
    const original = Fragment.from([schema.text('**正文** '), image, schema.text(' *斜体*')]);
    const converted = inlineContent(original);
    expect(converted.child(0).marks.map((mark) => mark.type.name)).toEqual(['strong']);
    expect(converted.child(2)).toBe(image);
    expect(converted.lastChild!.marks.map((mark) => mark.type.name)).toEqual(['em']);
  });
});
