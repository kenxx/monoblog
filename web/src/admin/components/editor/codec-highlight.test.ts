import { describe, expect, it } from 'vitest';
import { EditorState } from 'prosemirror-state';
import { renderMarkdownFull } from '../../../lib/markdown';
import { MarkdownDocument } from './codec';
import { editorSchema as schema } from './schema';

function replace(document: MarkdownDocument, text: string, value: string) {
  let position = -1;
  document.doc.descendants((node, pos) => {
    if (node.isText && node.text?.includes(text) && position < 0) position = pos + node.text.indexOf(text);
  });
  if (position < 0) throw new Error('fixture text missing');
  const state = EditorState.create({ schema, doc: document.doc });
  return document.serialize(state.apply(state.tr.insertText(value, position, position + text.length)).doc);
}

describe('highlight editor codec', () => {
  it('exposes editable highlight marks and preserves unchanged source exactly', () => {
    const source = '\n==old **bold**== and normal\n\n<custom>unknown</custom>\n';
    const document = new MarkdownDocument(source);
    expect(document.doc.firstChild?.firstChild?.marks.map((mark) => mark.type.name)).toEqual(['highlight']);
    expect(document.serialize(document.doc)).toBe(source);
    const output = replace(document, 'old', 'new');
    expect(output).toContain('==new **bold**==');
    expect(output).toContain('\n\n<custom>unknown</custom>\n');
    expect(new MarkdownDocument(output).doc.firstChild?.firstChild?.marks[0].type.name).toBe('highlight');
  });

  it('a newly applied highlight mark writes shared syntax and renders publicly', async () => {
    const document = new MarkdownDocument('选择文字\n');
    const state = EditorState.create({ schema, doc: document.doc });
    const next = state.apply(state.tr.addMark(1, 5, schema.marks.highlight.create()));
    const output = document.serialize(next.doc);
    expect(output).toBe('==选择文字==\n');
    expect((await renderMarkdownFull(output)).html).toContain('<mark>选择文字</mark>');
  });

  it('retains nested code, color, math, links, and untouched Mermaid after an edit', () => {
    const source =
      'old ==`code` <color=red>**red**</color> $x^2$ [link](/post/)==\n\n```mermaid\ngraph TD; A-->B;\n```\n';
    const output = replace(new MarkdownDocument(source), 'old', 'new');
    const document = new MarkdownDocument(output);
    let codeMarks: string[] = [];
    let colorMarks: string[] = [];
    document.doc.descendants((node) => {
      if (node.isText && node.text === 'code') codeMarks = node.marks.map((mark) => mark.type.name);
      if (node.isText && node.text === 'red') colorMarks = node.marks.map((mark) => mark.type.name);
    });
    expect(codeMarks).toEqual(['highlight', 'code']);
    expect(colorMarks, output).toEqual(['strong', 'highlight', 'color']);
    expect(output).toContain('$x^2$');
    expect(output).toContain('[link](/post/)');
    expect(output).toContain('\n\n```mermaid\ngraph TD; A-->B;\n```\n');
  });

  it('editing escaped literal delimiters does not turn them into highlights', () => {
    const source = 'old \\==literal== and `==code==`\n';
    const output = replace(new MarkdownDocument(source), 'old', 'new');
    const reparsed = new MarkdownDocument(output).doc;
    expect(reparsed.textContent).toBe('new ==literal== and ==code==');
    reparsed.descendants((node) => expect(node.marks.some((mark) => mark.type.name === 'highlight')).toBe(false));
  });

  it('ordinary double hyphens stay literal while a visual strike mark writes standard syntax', () => {
    const original = new MarkdownDocument('--normal-- and text');
    expect(original.doc.firstChild?.firstChild?.marks).toEqual([]);
    const document = new MarkdownDocument('删除');
    const state = EditorState.create({ schema, doc: document.doc });
    const next = state.apply(state.tr.addMark(1, 3, schema.marks.strike.create()));
    expect(document.serialize(next.doc)).toBe('~~删除~~');
  });

  it.each([' 选中文字 ', '=选中文字=', '选中文字', ' **符号** '])(
    'preserves highlighted selections with spaces and adjacent punctuation: %s',
    async (text) => {
      const document = new MarkdownDocument('before');
      const paragraph = schema.nodes.paragraph.create(null, schema.text(text, [schema.marks.highlight.create()]));
      const changed = schema.nodes.doc.create(null, paragraph);
      const output = document.serialize(changed);
      const reparsed = new MarkdownDocument(output).doc;
      expect(reparsed.textContent, output).toBe(text);
      expect(
        reparsed.firstChild?.firstChild?.marks.map((mark) => mark.type.name),
        output,
      ).toContain('highlight');
      expect((await renderMarkdownFull(output)).html, output).toContain('<mark>');
    },
  );

  it('literal equal characters adjoining a highlighted selection survive saving', () => {
    const document = new MarkdownDocument('old');
    const paragraph = schema.nodes.paragraph.create(null, [
      schema.text('='),
      schema.text('重点', [schema.marks.highlight.create()]),
      schema.text('='),
    ]);
    const output = document.serialize(schema.nodes.doc.create(null, paragraph));
    const reparsed = new MarkdownDocument(output).doc;
    expect(reparsed.textContent, output).toBe('=重点=');
    const markedText: string[] = [];
    reparsed.descendants((node) => {
      if (node.marks.some((mark) => mark.type.name === 'highlight')) markedText.push(node.text || '');
    });
    expect(markedText, output).toEqual(['重点']);
  });
});
