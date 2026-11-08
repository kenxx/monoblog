import { describe, expect, it } from 'vitest';
import { EditorState } from 'prosemirror-state';
import { TextSelection } from 'prosemirror-state';
import { toggleMark } from 'prosemirror-commands';
import { MarkdownDocument } from './codec';
import { editorSchema as schema } from './schema';

function edit(source: string, old: string, replacement: string) {
  const document = new MarkdownDocument(source);
  let position = -1;
  document.doc.descendants((node, pos) => {
    if (node.isText && node.text?.includes(old) && position < 0) position = pos + node.text.indexOf(old);
  });
  if (position < 0) throw new Error('fixture text missing');
  const state = EditorState.create({ schema, doc: document.doc });
  return document.serialize(state.apply(state.tr.insertText(replacement, position, position + old.length)).doc);
}

describe('own Markdown document codec', () => {
  it('opening and switching modes can retain source exactly, including unknown HTML and spacing', () => {
    const source = '\n# Heading\n\n\n<div data-x="1">**custom**</div>\n\n[ref]: /target "title"\n\n[reference][ref]\n';
    const document = new MarkdownDocument(source);
    expect(document.serialize(document.doc)).toBe(source);
    expect(document.doc.child(1).type.name).toBe('raw_block');
    expect(document.doc.lastChild?.firstChild?.type.name).toBe('raw_inline');
  });

  it('editing one block preserves unmodified HTML, reference definitions, and Mermaid code verbatim', () => {
    const source =
      'Paragraph\n\n<div><script>danger()</script></div>\n\n[ref]: /target\n\n```mermaid\ngraph TD; A-->B;\n```\n';
    const output = edit(source, 'Paragraph', 'Changed');
    expect(output).toBe(source.replace('Paragraph', 'Changed'));
  });

  it('table alignment and task checked state survive editing and reparsing', () => {
    const source = '| Name | Count |\n| :--- | ---: |\n| old | 2 |\n\n- [x] finished\n- [ ] waiting\n';
    const output = edit(source, 'old', 'new');
    const reparsed = new MarkdownDocument(output).doc;
    expect(reparsed.firstChild?.type.name).toBe('table');
    expect(reparsed.firstChild?.firstChild?.child(0).attrs.align).toBe('left');
    expect(reparsed.firstChild?.firstChild?.child(1).attrs.align).toBe('right');
    expect(reparsed.child(1).child(0).attrs.checked).toBe(true);
    expect(reparsed.child(1).child(1).attrs.checked).toBe(false);
    expect(reparsed.textContent).toContain('new');
  });

  it('color and inline/block math are editable nodes and serialize through the shared syntax', () => {
    const source = '<color=red>old **bold**</color> and $x^2$\n\n$$\nx+y\n$$\n';
    const document = new MarkdownDocument(source);
    expect(document.doc.firstChild?.firstChild?.marks[0].type.name).toBe('color');
    expect(document.doc.child(1).type.name).toBe('math_block');
    const output = edit(source, 'old', 'new');
    expect(output).toContain('<color=red>new **bold**</color>');
    expect(output).toContain('$x^2$');
    const reparsed = new MarkdownDocument(output).doc;
    expect(reparsed.child(1).attrs.latex).toBe('x+y');
  });

  it('changed unsupported raw atoms retain the supplied original syntax instead of executing it', () => {
    const document = new MarkdownDocument('<iframe src="/private"></iframe>\n');
    const state = EditorState.create({ schema, doc: document.doc });
    const changed = state.apply(state.tr.setNodeMarkup(0, undefined, { kind: 'html', source: '<custom>new</custom>' }));
    expect(document.serialize(changed.doc)).toBe('<custom>new</custom>\n');
  });

  it('editing a paragraph retains outer marks around inline code', () => {
    const output = edit('old **`code`** and [*link*](/target)\n', 'old', 'new');
    const document = new MarkdownDocument(output);
    let codeMarks: string[] = [];
    document.doc.descendants((node) => {
      if (node.isText && node.text === 'code') codeMarks = node.marks.map((mark) => mark.type.name);
    });
    expect(codeMarks).toEqual(['strong', 'code']);
    expect(output).toContain('**`code`**');
    expect(output).toContain('[*link*](/target)');
  });

  it('inserting independent blocks before the original first block keeps valid Markdown boundaries', () => {
    const document = new MarkdownDocument('# 从这里开始写作\n\nParagraph\n');
    const state = EditorState.create({ schema, doc: document.doc });
    const next = state.apply(state.tr.insert(0, schema.nodes.math_block.create({ latex: 'x^2' })));
    const output = document.serialize(next.doc);
    expect(output).toContain('$$\nx^2\n$$\n\n# 从这里开始写作');
    const parsed = new MarkdownDocument(output).doc;
    expect(parsed.childCount).toBe(3);
    expect(parsed.child(0).type.name).toBe('math_block');
    expect(parsed.child(1).type.name).toBe('heading');
  });

  it('marks inside a nested list invalidate original block text and survive serialization', () => {
    const document = new MarkdownDocument('- 默认所见即所得\n- next\n');
    let state = EditorState.create({ schema, doc: document.doc });
    state = state.apply(state.tr.setSelection(TextSelection.create(state.doc, 3, 11)));
    toggleMark(schema.marks.strong)(state, (tr) => {
      state = state.apply(tr);
    });
    state = state.apply(state.tr.addMark(3, 11, schema.marks.link.create({ href: '/target' })));
    const output = document.serialize(state.doc);
    expect(output).toContain('[**默认所见即所得**](/target)');
    expect(
      new MarkdownDocument(output).doc
        .child(0)
        .child(0)
        .firstChild?.firstChild?.marks.map((mark) => mark.type.name),
    ).toEqual(['strong', 'link']);
  });
});
