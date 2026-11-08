import { Fragment } from 'prosemirror-model';
import type { Mark, Node as EditorNode } from 'prosemirror-model';
import { closeHistory } from 'prosemirror-history';
import { TextSelection } from 'prosemirror-state';
import type { EditorState, Transaction } from 'prosemirror-state';
import { unified } from 'unified';
import remarkParse from 'remark-parse';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import { remarkHighlight } from '../../../lib/markdown-highlight';
import { normalizeColor } from '../../../lib/markdown-color';
import { editorSchema as schema } from './schema';
import { applyTypedEntities, protectedTypedEntityRanges } from './inline-entities';

interface Ast {
  type: string;
  children?: Ast[];
  position?: { start: { offset?: number }; end: { offset?: number } };
}
type Range = readonly [from: number, to: number];
interface Format {
  from: number;
  to: number;
  mark: Mark;
}
interface Plan {
  formats: Format[];
  removals: Range[];
  spaces: Set<number>;
}
export interface InlineInputRange {
  from: number;
  to: number;
}
export const INLINE_CONVERSION = 'markdownInlineConversion';

const PREFIX = 'x ';
const parser = unified().use(remarkParse).use(remarkGfm).use(remarkMath).use(remarkHighlight);

function parse(source: string): Ast {
  const input = PREFIX + source;
  // The prefix keeps a text block's contents out of heading/list/HTML block parsing.
  return parser.runSync(parser.parse(input), input) as unknown as Ast;
}
function range(node: Ast): Range | null {
  const from = node.position?.start.offset,
    to = node.position?.end.offset;
  return from === undefined || to === undefined ? null : [from - PREFIX.length, to - PREFIX.length];
}
function visit(node: Ast, callback: (node: Ast) => boolean | void) {
  if (callback(node) === false) return;
  node.children?.forEach((child) => visit(child, callback));
}
function overlaps(from: number, to: number, protectedRanges: Range[]): boolean {
  return protectedRanges.some(([start, end]) => start < to && end > from);
}
function escaped(source: string, offset: number): boolean {
  let slashes = 0;
  while (offset > 0 && source[--offset] === '\\') slashes++;
  return slashes % 2 === 1;
}

/** Hyphen aliases are local shortcuts; code, HTML, URLs and words stay literal. */
function strikeAliases(source: string, tree: Ast, single = false, protection: Range[] = []): string {
  const protectedRanges: Range[] = [...protection];
  visit(tree, (node) => {
    const bounds = range(node);
    if (!bounds) return;
    if (['inlineCode', 'html', 'image', 'definition'].includes(node.type)) {
      protectedRanges.push(bounds);
      return false;
    }
    if (['link', 'linkReference'].includes(node.type) && node.children?.length) {
      if (node.type === 'link' && !source.slice(bounds[0], bounds[1]).startsWith('[')) {
        // Autolink and bare URL labels are the URL itself, not editable Markdown labels.
        protectedRanges.push(bounds);
        return false;
      }
      const first = range(node.children[0]),
        last = range(node.children.at(-1)!);
      if (first && last) protectedRanges.push([bounds[0], first[0]], [last[1], bounds[1]]);
    }
  });
  const replacements: number[] = [];
  const openings = new Map<number, number>();
  for (const match of source.matchAll(/-+/g)) {
    const offset = match.index;
    const size = match[0].length;
    if (
      (size !== 2 && !(single && size === 1)) ||
      escaped(source, offset) ||
      overlaps(offset, offset + size, protectedRanges)
    )
      continue;
    const before = source[offset - 1] ?? '',
      after = source[offset + size] ?? '';
    const word = size === 1 ? /[\p{L}\p{N}_]/u : /[a-z\d_]/i;
    const canOpen = Boolean(after) && !/\s/.test(after) && !word.test(before);
    const canClose = Boolean(before) && !/\s/.test(before) && !word.test(after);
    const opening = openings.get(size);
    if (opening !== undefined && canClose) {
      for (let index = 0; index < size; index++) replacements.push(opening + index, offset + index);
      openings.delete(size);
    } else if (canOpen) openings.set(size, offset);
  }
  let result = source;
  for (const offset of replacements) result = result.slice(0, offset) + '~' + result.slice(offset + 1);
  return result;
}

function delimiterRun(source: string, offset: number): Range {
  const char = source[offset];
  let from = offset,
    to = offset + 1;
  while (from > 0 && source[from - 1] === char) from--;
  while (to < source.length && source[to] === char) to++;
  return [from, to];
}

function inlineSource(content: Fragment): { source: string; opaque: Range[] } {
  let source = '';
  const opaque: Range[] = [];
  content.forEach((node, offset) => {
    // Existing code and atom contents cannot become new Markdown syntax. Keep
    // one placeholder per document position so AST offsets still match the model.
    if (!node.isText || node.marks.some((mark) => mark.type === schema.marks.code)) {
      opaque.push([offset, offset + node.nodeSize]);
      source += node.type === schema.nodes.hard_break ? '\n' : '\ufffc'.repeat(node.nodeSize);
    } else source += node.text;
  });
  return { source, opaque };
}

function plan(content: Fragment, input?: readonly Range[]): Plan {
  const { source, opaque } = inlineSource(content);
  const protectedRanges: Range[] = (input === undefined ? [] : protectedTypedEntityRanges(source)).map((range) => [
    range.from,
    range.to,
  ]);
  const transformed = strikeAliases(source, parse(source), input !== undefined, protectedRanges);
  // Escaping one marker protects its whole run. Otherwise CommonMark may use
  // the second star in \**literal** as an unintended emphasis opener.
  const escapedDelimiters: Range[] = [...source.matchAll(/([*_~=`-])\1*/g)]
    .filter((match) => escaped(source, match.index))
    .map((match) => [match.index, match.index + match[0].length]);
  const result: Plan = { formats: [], removals: [], spaces: new Set() };
  visit(parse(transformed), (node) => {
    const bounds = range(node);
    if (!bounds) return;
    const [from, to] = bounds;
    const opening = delimiterRun(source, from),
      closing = delimiterRun(source, to - 1);
    const eligible =
      input === undefined ||
      (opening[1] - opening[0] === closing[1] - closing[0] &&
        input.some(([start, end]) => overlaps(start, end, [opening, closing])));
    const markName = { strong: 'strong', emphasis: 'em', delete: 'strike', highlight: 'highlight' }[node.type];
    if (markName) {
      const size = node.type === 'emphasis' || (node.type === 'delete' && transformed[from + 1] !== '~') ? 1 : 2;
      if (!eligible) return;
      if (overlaps(from, from + size, protectedRanges) || overlaps(to - size, to, protectedRanges)) return false;
      if (overlaps(from, from + size, escapedDelimiters) || overlaps(to - size, to, escapedDelimiters)) return false;
      result.formats.push({ from: from + size, to: to - size, mark: schema.marks[markName].create() });
      result.removals.push([from, from + size], [to - size, to]);
    }
    if (node.type !== 'inlineCode') return;
    if (!eligible) return false;
    if (protectedRanges.some(([start, end]) => start < to && end > from && (start !== from || end !== to)))
      return false;
    if (overlaps(from, to, opaque)) return false;
    const ticks = transformed.slice(from, to).match(/^`+/)?.[0].length ?? 0;
    if (!ticks || overlaps(from, from + ticks, escapedDelimiters)) return false;
    const start = from + ticks,
      end = to - ticks;
    const body = transformed.slice(start, end);
    result.formats.push({ from: start, to: end, mark: schema.marks.code.create() });
    result.removals.push([from, start], [end, to]);
    for (const match of body.matchAll(/\r\n|\r|\n/g)) {
      if (match[0].length === 2) result.removals.push([start + match.index, start + match.index + 1]);
      result.spaces.add(start + match.index + match[0].length - 1);
    }
    const normalized = body.replace(/\r\n|\r|\n/g, ' ');
    if (normalized.startsWith(' ') && normalized.endsWith(' ') && /[^ ]/.test(normalized)) {
      result.removals.push([start, start + (body.startsWith('\r\n') ? 2 : 1)], [end - 1, end]);
    }
    return false;
  });
  return result;
}

/** Apply closed inline syntax without reparsing or replacing existing marks and atoms. */
export function inlineContent(content: Fragment): Fragment {
  const { formats, removals, spaces } = plan(content);
  if (!formats.length) return content;
  const output: EditorNode[] = [];
  content.forEach((node, offset) => {
    const end = offset + node.nodeSize;
    const cuts = new Set([offset, end]);
    for (const [from, to] of [...removals, ...formats.map((format) => [format.from, format.to] as const)]) {
      if (from > offset && from < end) cuts.add(from);
      if (to > offset && to < end) cuts.add(to);
    }
    const boundaries = [...cuts].sort((a, b) => a - b);
    for (let index = 1; index < boundaries.length; index++) {
      const from = boundaries[index - 1],
        to = boundaries[index];
      if (removals.some(([start, finish]) => from >= start && to <= finish)) continue;
      let marks = node.marks;
      for (const format of formats) {
        if (from >= format.from && to <= format.to) marks = format.mark.addToSet(marks);
      }
      if (!node.isText) {
        output.push(node.mark(marks));
        continue;
      }
      const text = node.text!.slice(from - offset, to - offset);
      let normalized = '';
      for (let char = 0; char < text.length; char++) normalized += spaces.has(from + char) ? ' ' : text[char];
      output.push(schema.text(normalized, marks));
    }
  });
  const converted = Fragment.from(output);
  return converted.eq(content) ? content : converted;
}

/** Enter conversion is one undo step and leaves the cursor ready for plain text. */
export function convertInline(state: EditorState): Transaction | null {
  const { $from, empty } = state.selection;
  if (
    !empty ||
    !['paragraph', 'heading'].includes($from.parent.type.name) ||
    $from.parentOffset !== $from.parent.content.size
  )
    return null;
  const content = inlineContent($from.parent.content);
  if (content === $from.parent.content) return null;
  const tr = state.tr.replaceWith($from.start(), $from.end(), content);
  tr.setSelection(TextSelection.create(tr.doc, $from.start() + content.size));
  tr.setStoredMarks([]);
  return closeHistory(tr).scrollIntoView();
}

/** Newly inserted delimiters convert in place; untouched loaded literals never do. */
export function convertTypedInline(state: EditorState, input: readonly InlineInputRange[]): Transaction | null {
  const plans: { start: number; value: Plan }[] = [];
  const seen = new Set<number>();
  for (const range of input) {
    if (range.to <= range.from) continue;
    state.doc.nodesBetween(Math.max(0, range.from - 1), Math.min(state.doc.content.size, range.to + 1), (node, pos) => {
      if (!node.isTextblock) return;
      if (seen.has(pos) || !['paragraph', 'heading'].includes(node.type.name)) return false;
      seen.add(pos);
      const start = pos + 1;
      const ranges = input
        .filter((span) => span.to > start && span.from < start + node.content.size)
        .map((span): Range => [Math.max(0, span.from - start), Math.min(node.content.size, span.to - start)]);
      const value = plan(node.content, ranges);
      if (value.formats.length) plans.push({ start, value });
      return false;
    });
  }
  const tr = state.tr;
  const removals: Range[] = [];
  for (const { start, value } of plans) {
    for (const { from, to, mark } of value.formats) tr.addMark(start + from, start + to, mark);
    for (const offset of value.spaces) tr.insertText(' ', start + offset, start + offset + 1);
    for (const [from, to] of value.removals) removals.push([start + from, start + to]);
  }
  const merged: [number, number][] = [];
  for (const [from, to] of removals.sort((a, b) => a[0] - b[0])) {
    const last = merged.at(-1);
    if (last && from <= last[1]) last[1] = Math.max(last[1], to);
    else merged.push([from, to]);
  }
  for (const [from, to] of merged.reverse()) tr.delete(from, to);
  const mapped = input.map((range) => ({ from: tr.mapping.map(range.from, 1), to: tr.mapping.map(range.to, -1) }));
  applyTypedEntities(tr, mapped);
  if (!tr.docChanged) return null;
  // Retain an existing deliberate typing mode, rather than inheriting a newly
  // converted code/format mark into the ordinary text that follows it.
  tr.setStoredMarks(state.storedMarks ?? state.selection.$from.marks());
  return closeHistory(tr).setMeta(INLINE_CONVERSION, true);
}

interface ConfirmedCandidate {
  from: number;
  to: number;
  opening: Range;
  closing: Range;
}

/** Pick the outer expression ending immediately before the confirmation space. */
function confirmedCandidate(source: string, end: number): ConfirmedCandidate | null {
  const protection = protectedTypedEntityRanges(source).map((range): Range => [range.from, range.to]);
  const tree = parse(strikeAliases(source, parse(source), true, protection));
  const candidates: ConfirmedCandidate[] = [];
  const literal: Range[] = [];
  visit(tree, (node) => {
    const bounds = range(node);
    if (!bounds) return;
    const [from, to] = bounds;
    if (
      ['inlineCode', 'inlineMath', 'image', 'definition'].includes(node.type) ||
      (node.type === 'html' && source.slice(from, to) !== '</color>')
    )
      literal.push(bounds);
    if (
      to === end &&
      ['strong', 'emphasis', 'delete', 'highlight', 'inlineCode', 'link', 'image', 'inlineMath'].includes(node.type)
    ) {
      candidates.push({ from, to, opening: delimiterRun(source, from), closing: delimiterRun(source, to - 1) });
    }
  });
  const colors: { from: number; to: number }[] = [];
  for (const match of source.matchAll(/<color=([^<>\r\n]*)>|<\/color>/g)) {
    const from = match.index,
      to = from + match[0].length;
    if (escaped(source, from) || overlaps(from, to, literal)) continue;
    if (match[1] !== undefined) {
      if (normalizeColor(match[1])) colors.push({ from, to });
    } else if (colors.length) {
      const opening = colors.pop()!;
      if (to === end)
        candidates.push({ from: opening.from, to, opening: [opening.from, opening.to], closing: [from, to] });
    }
  }
  return candidates.sort((a, b) => a.from - b.from)[0] ?? null;
}

/** A space confirms fresh syntax; typing elsewhere never revisits loaded literals. */
export function convertConfirmedInline(state: EditorState, input: readonly InlineInputRange[]): Transaction | null {
  const { $from, empty } = state.selection;
  if (!empty || !['paragraph', 'heading'].includes($from.parent.type.name) || !$from.parentOffset) return null;
  const { source } = inlineSource($from.parent.content);
  const end = $from.parentOffset - 1;
  if (
    !/[ \u00a0]/.test(source[end] ?? '') ||
    !input.some((range) => range.from <= $from.pos - 1 && range.to >= $from.pos)
  )
    return null;
  const candidate = confirmedCandidate(source, end);
  if (!candidate) return null;
  const start = $from.start();
  const fresh = input.map((range): Range => [range.from - start, Math.min(range.to - start, end)]);
  if (!fresh.some(([from, to]) => to > from && overlaps(from, to, [candidate.opening, candidate.closing]))) return null;
  // Keep provenance when restricting input to this expression. Expanding to its
  // whole body would reinterpret loaded escaped literals inside a fresh color/link.
  const confirmed = input
    .map((range) => ({
      from: Math.max(range.from, start + candidate.from),
      to: Math.min(range.to, start + candidate.to),
    }))
    .filter((range) => range.to > range.from);
  return convertTypedInline(state, confirmed);
}
