import { isHistoryTransaction } from 'prosemirror-history';
import type { EditorState, Transaction } from 'prosemirror-state';
import type { EditorView } from 'prosemirror-view';
import { convertConfirmedInline, convertTypedInline, INLINE_CONVERSION } from './inline-convert';
import type { InlineInputRange } from './inline-convert';

const TEXT_INPUT = 'markdownTextInput';

function inputTransaction(tr: Transaction): boolean {
  return (
    tr.docChanged &&
    (tr.getMeta(TEXT_INPUT) || tr.getMeta('uiEvent') === 'paste' || tr.getMeta('composition') !== undefined)
  );
}

function mappedRanges(ranges: readonly InlineInputRange[], transactions: readonly Transaction[]): InlineInputRange[] {
  return ranges
    .map((range) => {
      let { from, to } = range;
      for (const tr of transactions) {
        from = tr.mapping.map(from, 1);
        to = tr.mapping.map(to, -1);
      }
      return { from, to };
    })
    .filter((range) => range.to > range.from);
}

/** Continuous typing stays one interval instead of keeping a range per character. */
function mergeRanges(ranges: InlineInputRange[]): InlineInputRange[] {
  const result: InlineInputRange[] = [];
  for (const range of ranges.sort((a, b) => a.from - b.from)) {
    const previous = result.at(-1);
    if (previous && range.from <= previous.to) previous.to = Math.max(previous.to, range.to);
    else result.push({ ...range });
  }
  return result;
}

function typedSpace(state: EditorState, ranges: readonly InlineInputRange[]): boolean {
  const { from, empty, $from } = state.selection;
  return (
    empty &&
    $from.parentOffset > 0 &&
    ranges.some((range) => range.from <= from - 1 && range.to >= from) &&
    /^[ \u00a0]$/.test(state.doc.textBetween(from - 1, from, '', '\ufffc'))
  );
}

/** Map only the inserted ranges through all later steps/transactions. */
function newInputRanges(transactions: readonly Transaction[]): InlineInputRange[] {
  const result: InlineInputRange[] = [];
  transactions.forEach((tr, index) => {
    if (!inputTransaction(tr)) return;
    tr.mapping.maps.forEach((map, step) => {
      map.forEach((_oldFrom, _oldTo, from, to) => {
        if (to <= from) return;
        from = tr.mapping.slice(step + 1).map(from, 1);
        to = tr.mapping.slice(step + 1).map(to, -1);
        result.push(...mappedRanges([{ from, to }], transactions.slice(index + 1)));
      });
    });
  });
  return result;
}

/** Input lifecycle is separate from the slash menu and from document parsing. */
export class RealtimeInlineInput {
  private view: EditorView | null = null;
  private composing = false;
  private pending: InlineInputRange[] = [];

  constructor(private readonly enabled: () => boolean) {}
  attach(view: EditorView) {
    this.view = view;
  }
  destroy() {
    this.view = null;
    this.pending = [];
  }

  text(view: EditorView, from: number, to: number, text: string, defaultTransaction: () => Transaction): boolean {
    if (!this.enabled() || !view.editable || this.composing || view.composing) return false;
    if (!['paragraph', 'heading'].includes(view.state.doc.resolve(from).parent.type.name)) return false;
    view.dispatch(defaultTransaction().setMeta(TEXT_INPUT, true));
    return true;
  }

  startComposition() {
    this.composing = true;
  }
  endComposition(view: EditorView) {
    this.composing = false;
    queueMicrotask(() => {
      if (this.view !== view || !this.enabled() || !view.editable || view.composing) return;
      const ranges = this.pending;
      // A real document transaction lets the controlled editor emit the final
      // Markdown even when no further keystroke follows compositionend.
      const tr = typedSpace(view.state, ranges) ? convertConfirmedInline(view.state, ranges) : null;
      if (tr) this.pending = [];
      if (tr) view.dispatch(tr);
    });
  }

  append(transactions: readonly Transaction[], oldState: EditorState, state: EditorState): Transaction | null {
    this.pending = mappedRanges(this.pending, transactions);
    if (!this.view?.editable || !this.enabled() || transactions.some(isHistoryTransaction)) {
      this.pending = [];
      return null;
    }
    if (transactions.some((tr) => tr.getMeta(INLINE_CONVERSION))) return null;
    let expected = oldState.selection;
    for (const tr of transactions) expected = expected.map(tr.doc, tr.mapping);
    if (!expected.eq(state.selection)) this.pending = [];
    const ranges = newInputRanges(transactions);
    const combined = mergeRanges([...this.pending, ...ranges]);
    if (this.composing || this.view.composing) {
      this.pending = combined;
      return null;
    }
    if (!ranges.length) return null;
    this.pending = combined;
    const paste = transactions.some((tr) => tr.getMeta('uiEvent') === 'paste');
    const tr = paste
      ? convertTypedInline(state, ranges)
      : typedSpace(state, ranges)
        ? convertConfirmedInline(state, combined)
        : null;
    if (tr) this.pending = [];
    return tr;
  }
}
