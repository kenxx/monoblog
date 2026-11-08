// @vitest-environment jsdom
import { DOMParser, DOMSerializer, Slice } from 'prosemirror-model';
import type { Node as EditorNode } from 'prosemirror-model';
import { EditorState } from 'prosemirror-state';
import { EditorView } from 'prosemirror-view';
import { describe, expect, it } from 'vitest';
import { MarkdownDocument } from './codec';
import { clipboardText, displayUrl, editorSchema as schema } from './schema';

/** A clipboard HTML string crosses a second DOM, just as a browser paste does. */
function roundtrip(doc: EditorNode) {
  const copied = document.createElement('div');
  copied.append(DOMSerializer.fromSchema(schema).serializeFragment(doc.content));
  const pasted = document.createElement('div');
  pasted.innerHTML = copied.innerHTML;
  return { html: copied.innerHTML, dom: pasted, doc: DOMParser.fromSchema(schema).parse(pasted) };
}
function parse(html: string) {
  const dom = document.createElement('div');
  dom.innerHTML = html;
  return DOMParser.fromSchema(schema).parse(dom);
}

describe('editor clipboard DOM contract', () => {
  it('allows ordinary email autolinks without enabling query headers or other schemes', () => {
    expect(displayUrl('mailto:writer@example.com')).toBe('mailto:writer@example.com');
    for (const url of [
      'mailto:writer@example.com?subject=x',
      'mailto:writer%0a@example.com',
      'javascript:alert(1)',
      'data:text/html,test',
    ]) {
      expect(displayUrl(url)).toBe('');
    }
    const original = new MarkdownDocument('<writer@example.com>');
    const copied = roundtrip(original.doc);
    expect(copied.dom.querySelector('a')?.getAttribute('href')).toBe('mailto:writer@example.com');
    expect(copied.doc.toJSON()).toEqual(original.doc.toJSON());
  });

  it('keeps inline and block LaTeX in saved Markdown instead of silently dropping them', () => {
    const source = 'before $x^2$ after\n\n$$\ny=z\n$$';
    const original = new MarkdownDocument(source);
    const pasted = roundtrip(original.doc).doc;
    expect(pasted.toJSON()).toEqual(original.doc.toJSON());
    const saved = new MarkdownDocument('').serialize(pasted);
    expect(saved).toContain('$x^2$');
    expect(saved).toContain('$$\ny=z\n$$');
    expect(new MarkdownDocument(saved).doc.toJSON()).toEqual(original.doc.toJSON());
  });

  it('keeps unknown inline/block source and its kind without treating it as code', () => {
    const source = '<custom data-x="a&b">raw</custom>\n\n<iframe src="/private"></iframe>';
    const original = new MarkdownDocument(source);
    const pasted = roundtrip(original.doc);
    expect(pasted.doc.toJSON()).toEqual(original.doc.toJSON());
    const saved = new MarkdownDocument('').serialize(pasted.doc);
    expect(saved).toContain('<custom data-x="a&b">raw</custom>');
    expect(saved).toContain('<iframe src="/private"></iframe>');
    expect(pasted.dom.querySelector('iframe')).toBeNull();
    expect(saved).not.toContain('```');
  });

  it('keeps task checkboxes, Mermaid language/meta and every column alignment', () => {
    const source =
      '- [x] finished\n- [ ] waiting\n- normal\n\n```mermaid title="flow"\ngraph TD; A-->B;\n```\n\n' +
      '| Left | Center | Right | Default |\n| :--- | :---: | ---: | --- |\n| a | b | c | d |';
    const original = new MarkdownDocument(source);
    const pasted = roundtrip(original.doc).doc;
    expect(pasted.toJSON()).toEqual(original.doc.toJSON());
    const saved = new MarkdownDocument('').serialize(pasted);
    expect(saved).toContain('- [x] finished');
    expect(saved).toContain('- [ ] waiting');
    expect(saved).toContain('```mermaid title="flow"');
    expect(new MarkdownDocument(saved).doc.toJSON()).toEqual(original.doc.toJSON());
  });

  it.each(['red', '#f00', '#aabbccdd', 'rgb(10, 20, 30)', 'rgba(10, 20, 30, 0.5)'])(
    'keeps the normalized color %s together with other marks',
    (color) => {
      const source = `<color=${color}>**bold** and ==highlight==</color>`;
      const original = new MarkdownDocument(source);
      const pasted = roundtrip(original.doc).doc;
      expect(pasted.toJSON()).toEqual(original.doc.toJSON());
      expect(new MarkdownDocument('').serialize(pasted)).toContain(`<color=${color}>`);
    },
  );

  it('encodes arbitrary formula and raw attributes as inert data and text', () => {
    const latex = '\\text{"quoted" & <img src=x onerror=alert(1)>}\n\\frac{a}{b}';
    const source = '<script>alert("source")</script>\n<&"quoted" />';
    const original = schema.nodes.doc.create(null, [
      schema.nodes.paragraph.create(null, [
        schema.nodes.inline_math.create({ latex }),
        schema.nodes.raw_inline.create({ source }),
      ]),
      schema.nodes.math_block.create({ latex }),
      schema.nodes.raw_block.create({ source, kind: 'custom "kind"' }),
      schema.nodes.code_block.create(
        { language: 'custom', meta: 'title="quoted" & <unsafe>' },
        schema.text('a\n  b\n'),
      ),
    ]);
    const pasted = roundtrip(original);
    expect(pasted.doc.toJSON()).toEqual(original.toJSON());
    expect(pasted.dom.querySelector('script,img,unsafe')).toBeNull();
  });

  it('retains ordinary external HTML formatting, code language, alignment and task state', () => {
    const pasted = parse(
      '<p><strong>bold</strong> <span style="color:red">red</span> <code>inline</code></p>' +
        '<pre><code class="language-javascript">const x = 1;\n</code></pre>' +
        '<ul><li><input type="checkbox" checked>done</li><li>ordinary</li></ul>' +
        '<table><tr><th align="center">head</th></tr><tr><td style="text-align:right">cell</td></tr></table>',
    );
    expect(pasted.child(0).firstChild?.marks[0].type.name).toBe('strong');
    expect(pasted.child(0).child(2).marks[0].attrs.color).toBe('red');
    expect(pasted.child(1).attrs.language).toBe('javascript');
    expect(pasted.child(1).textContent).toBe('const x = 1;\n');
    expect(pasted.child(2).child(0).attrs.checked).toBe(true);
    expect(pasted.child(2).child(1).attrs.checked).toBeNull();
    expect(pasted.child(3).child(0).child(0).attrs).toEqual({ header: true, align: 'center' });
    expect(pasted.child(3).child(1).child(0).attrs).toEqual({ header: false, align: 'right' });
  });

  it('ignores invalid custom color/alignment attributes and incomplete math markers', () => {
    const pasted = parse(
      '<p><span data-editor-color="red; background:url(/private)">text</span>' +
        '<span data-editor-node="inline_math">ordinary</span></p>' +
        '<ul><li data-checked="invalid">item</li></ul>' +
        '<table><tr><td data-editor-align="left;background:red">cell</td></tr></table>',
    );
    expect(pasted.firstChild?.firstChild?.marks).toEqual([]);
    expect(pasted.firstChild?.textContent).toBe('textordinary');
    expect(pasted.child(1).firstChild?.attrs.checked).toBeNull();
    expect(pasted.lastChild?.firstChild?.firstChild?.attrs.align).toBeNull();
    expect(roundtrip(pasted).html).not.toContain('background');
  });

  it('does not mistake a nested task checkbox for its ordinary parent list item', () => {
    const pasted = parse(
      '<ul><li><p>ordinary parent</p><ul><li><input type="checkbox" checked>nested task</li></ul></li></ul>',
    );
    expect(pasted.firstChild?.firstChild?.attrs.checked).toBeNull();
    expect(pasted.firstChild?.firstChild?.lastChild?.firstChild?.attrs.checked).toBe(true);
    const source = '- ordinary parent\n  - [x] nested task';
    const original = new MarkdownDocument(source);
    expect(roundtrip(original.doc).doc.toJSON()).toEqual(original.doc.toJSON());
  });

  it('keeps original unsafe link/image source while leaving their displayed URL inert', () => {
    const link = schema.marks.link.create({ href: 'javascript:alert(1)', title: 'author source' });
    const original = schema.nodes.doc.create(
      null,
      schema.nodes.paragraph.create(null, [
        schema.text('link', [link]),
        schema.nodes.image.create({ src: 'data:text/html,<script>x</script>', alt: 'image' }),
      ]),
    );
    const pasted = roundtrip(original);
    expect(pasted.doc.toJSON()).toEqual(original.toJSON());
    expect(pasted.dom.querySelector('a')?.getAttribute('href')).toBeNull();
    expect(pasted.dom.querySelector('img')?.getAttribute('src')).toBeNull();
    expect(pasted.dom.querySelector('script')).toBeNull();
    const saved = new MarkdownDocument('').serialize(pasted.doc);
    expect(new MarkdownDocument(saved).doc.firstChild?.firstChild?.marks[0].attrs.href).toBe('javascript:alert(1)');
  });

  it('uses the browser clipboard HTML path and also includes LaTeX/raw source in the plain-text fallback', () => {
    const original = new MarkdownDocument('before $x^2$ after\n\n$$\ny=z\n$$\n\n<custom>raw</custom>');
    const from = new EditorView(document.createElement('div'), {
      state: EditorState.create({ schema, doc: original.doc }),
      clipboardTextSerializer: clipboardText,
    });
    const into = new EditorView(document.createElement('div'), { state: EditorState.create({ schema }) });
    try {
      const copied = from.serializeForClipboard(new Slice(original.doc.content, 0, 0));
      expect(copied.text).toContain('$x^2$');
      expect(copied.text).toContain('$$\ny=z\n$$');
      expect(copied.text).toContain('<custom>raw</custom>');
      const event = new Event('paste', { bubbles: true, cancelable: true });
      Object.defineProperty(event, 'clipboardData', {
        value: { getData: (type: string) => (type === 'text/html' ? copied.dom.innerHTML : copied.text) },
      });
      into.dom.dispatchEvent(event);
      expect(into.state.doc.toJSON()).toEqual(original.doc.toJSON());
      expect(new MarkdownDocument('').serialize(into.state.doc)).toContain('$x^2$');
    } finally {
      from.destroy();
      into.destroy();
    }
  });
});
