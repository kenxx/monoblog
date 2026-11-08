import { describe, expect, it } from 'vitest';
import { EditorState, TextSelection } from 'prosemirror-state';
import type { Node as EditorNode } from 'prosemirror-model';
import { history, undo } from 'prosemirror-history';
import { applyTypedEntities, protectedTypedEntityRanges } from './inline-entities';
import { editorSchema as schema } from './schema';
import { MarkdownDocument } from './codec';

function state(source: string | EditorNode[]) {
  const content = typeof source === 'string' ? (source ? schema.text(source) : undefined) : source;
  const doc = schema.nodes.doc.create(null, schema.nodes.paragraph.create(null, content));
  return EditorState.create({ schema, doc, selection: TextSelection.atEnd(doc), plugins: [history()] });
}
function convert(source: string, range = { from: 1, to: source.length + 1 }) {
  const original = state(source),
    tr = original.tr;
  const changed = applyTypedEntities(tr, [range]);
  return { changed, tr, doc: tr.doc, original };
}
function marks(doc: EditorNode, name: string) {
  const found: { text: string; attrs: Record<string, unknown> }[] = [];
  doc.descendants((node) => {
    for (const mark of node.marks)
      if (mark.type.name === name) found.push({ text: node.textContent, attrs: mark.attrs });
  });
  return found;
}

describe('newly completed inline entities', () => {
  it('converts a closed link including its title and balanced URL parentheses', () => {
    const source = 'before [read this](https://example.com/a_(b) "title") after';
    const { changed, doc } = convert(source, { from: source.lastIndexOf(')') + 1, to: source.lastIndexOf(')') + 2 });
    expect(changed).toBe(true);
    expect(doc.textContent).toBe('before read this after');
    expect(marks(doc, 'link')).toEqual([
      { text: 'read this', attrs: { href: 'https://example.com/a_(b)', title: 'title' } },
    ]);
  });

  it('retains pre-existing bold/color marks while removing only the link shell', () => {
    const original = state([
      schema.text('before [read ', [schema.marks.color.create({ color: 'red' })]),
      schema.text('this', [schema.marks.strong.create()]),
      schema.text('](/article/ "hint") after'),
    ]);
    const tr = original.tr;
    const closing = tr.doc.textContent.indexOf(')') + 1;
    expect(applyTypedEntities(tr, [{ from: closing, to: closing + 1 }])).toBe(true);
    expect(tr.doc.textContent).toBe('before read this after');
    expect(marks(tr.doc, 'strong')[0].text).toBe('this');
    expect(
      marks(tr.doc, 'color')
        .map((item) => item.text)
        .join(''),
    ).toBe('before read ');
    expect(
      marks(tr.doc, 'link')
        .map((item) => item.text)
        .join(''),
    ).toBe('read this');
  });

  it('creates an image with decoded alt text and optional title', () => {
    const { doc } = convert('before ![a &amp; b](/image.webp "photo") after');
    const image = doc.firstChild!.child(1);
    expect(image.type.name).toBe('image');
    expect(image.attrs).toEqual({ src: '/image.webp', alt: 'a & b', title: 'photo' });
    expect(doc.firstChild!.lastChild!.text).toBe(' after');
  });

  it('turns TeX into a single atom without changing stars or escapes inside it', () => {
    const { doc } = convert('before $a*b*c + \\alpha$ after');
    const math = doc.firstChild!.child(1);
    expect(math.type.name).toBe('inline_math');
    expect(math.attrs.latex).toBe('a*b*c + \\alpha');
    expect(doc.firstChild!.lastChild!.text).toBe(' after');
  });

  it('links URL/email autolinks without leaving their angle brackets', () => {
    const { doc } = convert('<https://example.com/a> <mail@example.com>');
    expect(doc.textContent).toBe('https://example.com/a mail@example.com');
    expect(marks(doc, 'link')).toEqual([
      { text: 'https://example.com/a', attrs: { href: 'https://example.com/a', title: null } },
      { text: 'mail@example.com', attrs: { href: 'mailto:mail@example.com', title: null } },
    ]);
  });

  it('uses the safe shared color normalizer and keeps nested colors distinct', () => {
    const { doc } = convert('<color= RED >outer <color=#abc>inner</color> end</color>');
    expect(doc.textContent).toBe('outer inner end');
    expect(marks(doc, 'color')).toEqual([
      { text: 'outer ', attrs: { color: 'red' } },
      { text: 'inner', attrs: { color: '#abc' } },
      { text: ' end', attrs: { color: 'red' } },
    ]);
  });

  it('keeps existing atoms and marks in a newly closed color span', () => {
    const original = state([
      schema.text('<color=blue>A ', [schema.marks.em.create()]),
      schema.nodes.inline_math.create({ latex: 'x' }),
      schema.text(' B</color>'),
    ]);
    const tr = original.tr;
    expect(applyTypedEntities(tr, [{ from: 1, to: tr.doc.content.size - 1 }])).toBe(true);
    const math = tr.doc.firstChild!.child(1);
    expect(math.type.name).toBe('inline_math');
    expect(math.attrs.latex).toBe('x');
    expect(math.marks.some((mark) => mark.type.name === 'color')).toBe(true);
    expect(marks(tr.doc, 'em')[0].text).toBe('A ');
  });

  it('can put a new formula inside a new link in the same transaction', () => {
    const { doc } = convert('[$x+y$](/math/)');
    const math = doc.firstChild!.firstChild!;
    expect(math.type.name).toBe('inline_math');
    expect(math.attrs.latex).toBe('x+y');
    expect(math.marks[0].type.name).toBe('link');
    expect(math.marks[0].attrs.href).toBe('/math/');
  });

  it('converts complete entities before an unrelated code span or unfinished expression', () => {
    const { doc } = convert('[link](/article/) $x$ `literal` [unfinished](relative/');
    expect(marks(doc, 'link')[0].text).toBe('link');
    expect(doc.firstChild!.child(2).type.name).toBe('inline_math');
    expect(doc.textContent).toContain('`literal` [unfinished](relative/');
  });

  it('does not format previously loaded literal syntax when ordinary text is inserted', () => {
    const source = '[literal](/path) <color=red>literal</color> $literal$ new';
    expect(convert(source, { from: source.length - 2, to: source.length + 1 }).changed).toBe(false);
  });

  it.each([
    '\\[literal](/path)',
    '!\\[literal](/image.webp)',
    '\\$literal$',
    '\\<color=red>literal</color>',
    '`[literal](/path)`',
    '<span title="[literal](/path)">',
    '<color=url(evil)>literal</color>',
    '[unsafe](javascript:alert(1))',
    '![unsafe](data:image/svg+xml;base64,abc)',
    '[unsafe](https://user:password@example.com/)',
    '<mailto:a@b.test?subject=x>',
    '[partial](https://example.com',
    '![partial](/image.webp',
    '$partial',
    '<color=red>partial',
    '$line\nbreak$',
    '$$display$$',
    '``literal $x$ [link](/path) <color=red>red</color>',
    '$literal [link](/path) <color=red>red</color>',
    '![unfinished $x$ <color=red>red</color>',
    '[label](relative/$x$ "unfinished',
    '<span title="$x$"',
  ])('keeps unsupported, unsafe, escaped or unfinished input literal: %s', (source) => {
    const { changed, doc } = convert(source);
    expect(changed).toBe(false);
    expect(doc.textContent).toBe(source);
  });

  it('ignores literal syntax in code marks and code/raw blocks', () => {
    const original = state([schema.text('[literal](/path) $x$ <color=red>x</color>', [schema.marks.code.create()])]);
    expect(applyTypedEntities(original.tr, [{ from: 1, to: original.doc.content.size }])).toBe(false);
    for (const node of [
      schema.nodes.code_block.create(null, schema.text('[literal](/path)')),
      schema.nodes.raw_block.create({ source: '[literal](/path)' }),
    ]) {
      const doc = schema.nodes.doc.create(null, node);
      const tr = EditorState.create({ schema, doc }).tr;
      expect(applyTypedEntities(tr, [{ from: 0, to: doc.content.size }])).toBe(false);
    }
  });

  it('keeps an unrelated bookmark in the same paragraph correctly mapped', () => {
    const { tr } = convert('before [read](/article/) after');
    expect(tr.mapping.map(3)).toBe(3);
    expect(tr.mapping.mapResult(3).deletedAcross).toBe(false);
    expect(tr.mapping.map(26)).toBe(13);
  });

  it('undo restores all entity syntax in one step and serialization stays compatible', () => {
    const source = '[link](/article/) $x$ <color=red>red</color>';
    const { tr, original } = convert(source);
    const updated = original.apply(tr);
    const serialized = new MarkdownDocument('').serialize(updated.doc);
    const parsed = new MarkdownDocument(serialized).doc;
    expect(parsed.eq(updated.doc)).toBe(true);
    let undone = updated;
    expect(
      undo(updated, (transaction) => {
        undone = updated.apply(transaction);
      }),
    ).toBe(true);
    expect(undone.doc.eq(original.doc)).toBe(true);
  });
});

describe('entity protection for inline mark conversion', () => {
  it.each([
    '$a*b*c$',
    '$a*b*c',
    '[label](https://example.com/*a*/ "*title*")',
    '[label](https://example.com/*a*',
    '<color=red>',
    '<span title="*literal*">',
    '`*literal*`',
    '![*alt*](/image.webp)',
  ])('protects syntax inside %s', (source) => {
    const ranges = protectedTypedEntityRanges(source);
    const marker = source.indexOf('*') >= 0 ? source.indexOf('*') : source.indexOf('=');
    expect(ranges.some((range) => marker >= range.from && marker < range.to)).toBe(true);
  });

  it('allows formatting inside link labels and color content', () => {
    for (const source of ['[*label*](/article/)', '<color=red>*text*</color>']) {
      const marker = source.indexOf('*');
      expect(protectedTypedEntityRanges(source).some((range) => marker >= range.from && marker < range.to)).toBe(false);
    }
  });

  it('keeps unfinished image alt text opaque to formatting', () => {
    const source = 'before ![`alt` **strong**';
    const marker = source.indexOf('`');
    expect(protectedTypedEntityRanges(source).some((range) => marker >= range.from && marker < range.to)).toBe(true);
  });
});
