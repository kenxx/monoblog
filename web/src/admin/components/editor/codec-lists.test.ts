import { describe, expect, it } from 'vitest';
import { EditorState } from 'prosemirror-state';
import type { Node as EditorNode } from 'prosemirror-model';
import { MarkdownDocument } from './codec';
import { editorSchema as schema } from './schema';

function paragraph(text = '') {
  return schema.nodes.paragraph.create(null, text ? schema.text(text) : null);
}
function item(content: string | EditorNode[], checked: boolean | null = null) {
  return schema.nodes.list_item.create({ checked }, typeof content === 'string' ? paragraph(content) : content);
}
function bullet(...items: EditorNode[]) {
  return schema.nodes.bullet_list.create(null, items);
}
function ordered(start: number, ...items: EditorNode[]) {
  return schema.nodes.ordered_list.create({ start }, items);
}
function doc(...blocks: EditorNode[]) {
  return schema.nodes.doc.create(null, blocks);
}
function generated(document: EditorNode) {
  return new MarkdownDocument('').serialize(document);
}
function roundtrip(document: EditorNode) {
  return new MarkdownDocument(generated(document)).doc;
}
function edit(source: string, original: string, text: string) {
  const codec = new MarkdownDocument(source);
  let position = -1;
  codec.doc.descendants((node, pos) => {
    if (node.isText && node.text === original) position = pos;
  });
  expect(position).toBeGreaterThanOrEqual(0);
  const state = EditorState.create({ schema, doc: codec.doc });
  const next = state.apply(state.tr.insertText(text, position, position + original.length)).doc;
  return { source: codec.serialize(next), doc: next };
}

describe('编辑器生成的紧凑列表', () => {
  it('新无序列表相邻项只换行，嵌套列表紧邻父项与兄弟项', () => {
    const document = doc(
      bullet(item([paragraph('parent'), bullet(item('child one'), item('child two'))]), item('sibling')),
    );
    expect(generated(document)).toBe('- parent\n  - child one\n  - child two\n- sibling');
    expect(roundtrip(document).eq(document)).toBe(true);
  });

  it.each([0, 3, 99])('有序列表起始值 %i、递增与嵌套列表保真且不额外插空行', (start) => {
    const document = doc(ordered(start, item([paragraph('first'), bullet(item('child'))]), item('second')));
    const output = generated(document);
    expect(output).toMatch(new RegExp(`^${start}\\. first\\n +[-*] child\\n${start + 1}\\. second$`));
    expect(output).not.toContain('\n\n');
    expect(roundtrip(document).eq(document)).toBe(true);
  });

  it('多层混合有序、无序、任务项保留起始数字及 checked 属性', () => {
    const document = doc(
      bullet(
        item([
          paragraph('parent'),
          ordered(
            3,
            item([paragraph('numbered'), bullet(item('checked', true), item('waiting', false))]),
            item('numbered sibling'),
          ),
        ]),
        item('outer sibling'),
      ),
    );
    const output = generated(document);
    expect(output).toMatch(/^- parent\n\n  3\. numbered/);
    expect(output).not.toMatch(/checked\n\s*\n/);
    expect(output).toContain('3. numbered');
    expect(output).toContain('4. numbered sibling');
    expect(output).toContain('[x] checked');
    expect(output).toContain('[ ] waiting');
    expect(roundtrip(document).toJSON()).toEqual(document.toJSON());
  });

  it('嵌套列表后的父项段落与相邻引用保持独立，不成为子项或引用续行', () => {
    const quoted = (text: string) => schema.nodes.blockquote.create(null, paragraph(text));
    const document = doc(
      bullet(
        item([
          paragraph('parent'),
          bullet(item('nested')),
          paragraph('parent again'),
          quoted('one'),
          quoted('two'),
          paragraph('after quote'),
        ]),
        item('sibling'),
      ),
    );
    expect(roundtrip(document).eq(document)).toBe(true);
    const output = generated(document);
    expect(output).toContain('- nested\n\n  parent again');
    expect(output).toContain('> one\n\n  > two\n\n  after quote');
  });

  it('任务列表相邻项不留空行，修改文字后 checked 仍可保存恢复', () => {
    const changed = edit('- [x] old\n- [ ] waiting\n', 'old', 'done');
    expect(changed.source).toBe('- [x] done\n- [ ] waiting\n');
    expect(new MarkdownDocument(changed.source).doc.eq(changed.doc)).toBe(true);
  });

  it.each(['bullet', 'ordered'])('新 %s 列表保留中间和末尾空续项，不增加项目间空行', (kind) => {
    const list =
      kind === 'bullet'
        ? bullet(item('first'), item(''), item('third'), item(''))
        : ordered(3, item('first'), item(''), item('third'), item(''));
    const document = doc(list);
    const output = generated(document);
    expect(output).not.toContain('\n\n');
    expect(roundtrip(document).eq(document)).toBe(true);
    expect(roundtrip(document).firstChild!.childCount).toBe(4);
  });

  it('同项多个段落保留必要空行，嵌套子列表和相邻项无需额外空行', () => {
    const document = doc(
      bullet(
        item([paragraph('first paragraph'), paragraph('second paragraph'), bullet(item('nested'))]),
        item('next item'),
      ),
    );
    const output = generated(document);
    expect(output).toBe('- first paragraph\n\n  second paragraph\n  - nested\n- next item');
    expect(roundtrip(document).eq(document)).toBe(true);
    expect(roundtrip(document).firstChild!.firstChild!.childCount).toBe(3);
  });

  it('列表项中的引用、代码、未知 HTML 与多个段落都保持内容和边界', () => {
    const code = schema.nodes.code_block.create({ language: 'js' }, schema.text('console.log(1)'));
    const quote = schema.nodes.blockquote.create(null, paragraph('quoted'));
    const raw = schema.nodes.raw_block.create({ source: '<div>keep</div>', kind: 'html' });
    const document = doc(bullet(item([paragraph('before'), code, quote, raw, paragraph('after')]), item('next')));
    const output = generated(document);
    expect(output).toContain('```js\n  console.log(1)\n  ```');
    expect(output).toContain('  > quoted');
    expect(output).toContain('<div>keep</div>');
    expect(output).toContain('</div>\n\n  after');
    expect(roundtrip(document).toJSON()).toEqual(document.toJSON());
  });
});

describe('原始列表和合法空白保持不变', () => {
  it('未编辑时逐字保留原始松散列表、缩进及块间空行', () => {
    const source = '\n\n3) first\n\n   - child\n\n   - next child\n\n4) second\n\n\nparagraph\n\n';
    const codec = new MarkdownDocument(source);
    expect(codec.serialize(codec.doc)).toBe(source);
    const identical = schema.nodeFromJSON(codec.doc.toJSON());
    expect(codec.serialize(identical)).toBe(source);
  });

  it('只编辑相邻段落不会重写原始松散列表及其合法块间空行', () => {
    const source = 'paragraph\n\n\n- first\n\n- second\n\n  more detail\n\n\n```rust\ncode\n```\n';
    expect(edit(source, 'paragraph', 'changed').source).toBe(source.replace('paragraph', 'changed'));
  });

  it('修改列表后仅收紧项目与子列表边界，独立段落和块外原始空行保留', () => {
    const source = '\n\n- old\n\n  second paragraph\n\n  - nested\n\n- sibling\n\n\nend\n';
    const changed = edit(source, 'old', 'new');
    expect(changed.source).toBe('\n\n- new\n\n  second paragraph\n  - nested\n- sibling\n\n\nend\n');
    expect(new MarkdownDocument(changed.source).doc.eq(changed.doc)).toBe(true);
  });
});
