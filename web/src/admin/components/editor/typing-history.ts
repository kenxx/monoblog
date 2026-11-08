import { Mark } from 'prosemirror-model';
import type { Node as EditorNode, ResolvedPos } from 'prosemirror-model';
import { Plugin, TextSelection } from 'prosemirror-state';
import type { SelectionBookmark } from 'prosemirror-state';
import { isHistoryTransaction } from 'prosemirror-history';

/** History already owns selection bookmarks; keep explicit typing marks there too. */
class TypingBookmark implements SelectionBookmark {
  readonly anchor: number;
  readonly head: number;
  constructor(
    private readonly selection: ReturnType<TextSelection['getBookmark']>,
    private readonly marks: readonly Mark[],
  ) {
    this.anchor = selection.anchor;
    this.head = selection.head;
  }
  map(mapping: Parameters<SelectionBookmark['map']>[0]): TypingBookmark {
    return new TypingBookmark(this.selection.map(mapping), this.marks);
  }
  resolve(doc: EditorNode) {
    const selection = this.selection.resolve(doc);
    return selection instanceof TextSelection && selection.empty
      ? new TypingSelection(selection.$anchor, selection.$head, this.marks)
      : selection;
  }
}

class TypingSelection extends TextSelection {
  constructor(
    $anchor: ResolvedPos,
    $head: ResolvedPos,
    readonly typingMarks: readonly Mark[],
  ) {
    super($anchor, $head);
  }
  getBookmark(): TypingBookmark {
    return new TypingBookmark(super.getBookmark(), this.typingMarks);
  }
}

/** Mark state stays ephemeral; no placeholder text or schema attributes enter Markdown. */
export function typingHistoryPlugin(): Plugin {
  return new Plugin({
    appendTransaction(transactions, _oldState, state) {
      const selection = state.selection;
      if (!(selection instanceof TextSelection) || !selection.empty) return null;
      const history = transactions.some(isHistoryTransaction);
      const marks = history && selection instanceof TypingSelection ? selection.typingMarks : state.storedMarks;
      if (marks === null) {
        // An ordinary cursor move or format removal intentionally leaves the
        // previous typing mode. Do not keep a stale mode in its bookmark.
        return selection instanceof TypingSelection
          ? state.tr.setSelection(new TextSelection(selection.$anchor, selection.$head)).setMeta('addToHistory', false)
          : null;
      }
      if (
        selection instanceof TypingSelection &&
        Mark.sameSet(selection.typingMarks, marks) &&
        state.storedMarks !== null &&
        Mark.sameSet(state.storedMarks, marks)
      )
        return null;
      return state.tr
        .setSelection(new TypingSelection(selection.$anchor, selection.$head, marks))
        .setStoredMarks(marks)
        .setMeta('addToHistory', false);
    },
  });
}
