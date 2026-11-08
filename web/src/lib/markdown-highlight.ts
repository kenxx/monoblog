import type { Processor } from 'unified';

interface Point {
  offset: number;
  line: number;
  column: number;
}
interface Token {
  type: string;
  start: Point;
  end: Point;
  _open?: boolean;
  _close?: boolean;
}
type Event = ['enter' | 'exit', Token, Context];
type State = (code: number | null) => State | undefined;
type Resolver = (events: Event[], context: Context) => Event[];
interface Context {
  previous: number | null;
  events: Event[];
  parser: { constructs: { insideSpan: { null?: { resolveAll?: Resolver }[] } } };
}
interface Effects {
  enter(type: string): Token;
  exit(type: string): Token;
  consume(code: number): void;
}
export interface MarkdownHighlightNode {
  type: 'highlight';
  children: { type: string }[];
  data?: { hName: 'mark' };
}
interface CompileContext {
  enter(node: MarkdownHighlightNode, token: Token): void;
  exit(token: Token): void;
}
interface MarkdownState {
  enter(name: string): () => void;
  createTracker(info: unknown): { move(value: string): string; current(): Record<string, unknown> };
  containerPhrasing(node: MarkdownHighlightNode, info: unknown): string;
}

const TEMPORARY = 'highlightSequenceTemporary';
const MARKER = 61; // '='

function characterGroup(code: number | null): 0 | 1 | 2 {
  if (code === null || code < 0 || /\s/u.test(String.fromCodePoint(code))) return 1;
  return /[\p{P}\p{S}]/u.test(String.fromCodePoint(code)) ? 2 : 0;
}

/** Parse literal delimiters at token level so escapes, code and source positions survive. */
function tokenize(this: Context, effects: Effects, ok: State, nok: State): State {
  const previous = this.previous;
  const previousType = this.events.at(-1)?.[1].type;
  let size = 0;
  return start;

  function start(code: number | null): State | undefined {
    if (previous === MARKER && previousType !== 'characterEscape') return nok(code);
    effects.enter(TEMPORARY);
    return more(code);
  }

  function more(code: number | null): State | undefined {
    if (code === MARKER) {
      if (size === 2) return nok(code);
      effects.consume(code);
      size++;
      return more;
    }
    if (size !== 2) return nok(code);
    const before = characterGroup(previous);
    const after = characterGroup(code);
    const token = effects.exit(TEMPORARY);
    token._open = after === 0 || (after === 2 && before !== 0);
    token._close = before === 0 || (before === 2 && after !== 0);
    return ok(code);
  }
}

function resolveInside(events: Event[], context: Context): Event[] {
  const called = new Set<Resolver>();
  for (const construct of context.parser.constructs.insideSpan.null ?? []) {
    if (construct.resolveAll && !called.has(construct.resolveAll)) {
      called.add(construct.resolveAll);
      events = construct.resolveAll(events, context);
    }
  }
  return events;
}

function resolveAll(events: Event[], context: Context): Event[] {
  for (let index = 0; index < events.length; index++) {
    const closing = events[index];
    if (closing[0] !== 'enter' || closing[1].type !== TEMPORARY || !closing[1]._close) continue;
    for (let open = index - 1; open >= 0; open--) {
      const opening = events[open];
      if (opening[0] !== 'exit' || opening[1].type !== TEMPORARY || !opening[1]._open) continue;
      opening[1].type = closing[1].type = 'highlightSequence';
      const highlight: Token = { type: 'highlight', start: { ...opening[1].start }, end: { ...closing[1].end } };
      const text: Token = { type: 'highlightText', start: { ...opening[1].end }, end: { ...closing[1].start } };
      const replacement: Event[] = [
        ['enter', highlight, context],
        ['enter', opening[1], context],
        ['exit', opening[1], context],
        ['enter', text, context],
        ...resolveInside(events.slice(open + 1, index), context),
        ['exit', text, context],
        ['enter', closing[1], context],
        ['exit', closing[1], context],
        ['exit', highlight, context],
      ];
      // Micromark also retains this array internally: replace events in place.
      // Chunk insertion avoids the argument limit for long highlighted spans.
      events.splice(open - 1, index - open + 3);
      for (let offset = 0; offset < replacement.length; offset += 1024) {
        events.splice(open - 1 + offset, 0, ...replacement.slice(offset, offset + 1024));
      }
      index = open + replacement.length - 2;
      break;
    }
  }
  for (const event of events) if (event[1].type === TEMPORARY) event[1].type = 'data';
  return events;
}

function serializeHighlight(
  node: MarkdownHighlightNode,
  _parent: unknown,
  state: MarkdownState,
  info: unknown,
): string {
  const tracker = state.createTracker(info);
  const exit = state.enter('highlight');
  let value = tracker.move('==');
  value += state.containerPhrasing(node, { ...tracker.current(), before: '=', after: '=' });
  value += tracker.move('==');
  exit();
  return value;
}
serializeHighlight.peek = () => '=';
// Let remark-stringify encode whitespace and punctuation at mark boundaries,
// using its existing attention serializer instead of emitting invalid spans.
serializeHighlight.attention = () => ({ construct: 'highlight', markers: ['='], sizes: [2] });

/** Shared ==highlight== syntax for the editor and every Markdown rendering surface. */
export function remarkHighlight(this: Processor): void {
  const syntax = this.data('micromarkExtensions') ?? [];
  const construct = { name: 'highlight', tokenize, resolveAll };
  const extension = {
    text: { [MARKER]: construct },
    insideSpan: { null: [construct] },
    attentionMarkers: { null: [MARKER] },
  };
  // Runtime registries accept custom tokens/nodes that their closed TS unions omit.
  this.data('micromarkExtensions', [...syntax, extension as unknown as (typeof syntax)[number]]);

  const from = this.data('fromMarkdownExtensions') ?? [];
  const fromExtension = {
    canContainEols: ['highlight'],
    enter: {
      highlight(this: CompileContext, token: Token) {
        this.enter({ type: 'highlight', children: [], data: { hName: 'mark' } }, token);
      },
    },
    exit: {
      highlight(this: CompileContext, token: Token) {
        this.exit(token);
      },
    },
  };
  this.data('fromMarkdownExtensions', [...from, fromExtension as unknown as (typeof from)[number]]);

  const to = this.data('toMarkdownExtensions') ?? [];
  const toExtension = {
    handlers: { highlight: serializeHighlight },
    unsafe: [
      ...['before', 'after'].map((side) => ({
        character: '=',
        [side]: '=',
        inConstruct: 'phrasing',
        notInConstruct: [
          'autolink',
          'destinationLiteral',
          'destinationRaw',
          'reference',
          'titleQuote',
          'titleApostrophe',
        ],
      })),
      // A text '=' directly inside the opening == would create a triple run.
      {
        character: '=',
        inConstruct: 'highlight',
        notInConstruct: [
          'autolink',
          'destinationLiteral',
          'destinationRaw',
          'reference',
          'titleQuote',
          'titleApostrophe',
        ],
      },
    ],
  };
  this.data('toMarkdownExtensions', [...to, toExtension as (typeof to)[number]]);
}
