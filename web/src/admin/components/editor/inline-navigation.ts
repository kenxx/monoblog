import { NodeSelection, Plugin, TextSelection } from 'prosemirror-state';
import type { Command } from 'prosemirror-state';

/** Leave a format at its right edge without adding text or changing its content. */
export const exitInlineFormat: Command = (state, dispatch) => {
  const { selection } = state;
  if (selection instanceof NodeSelection && selection.node.isInline) {
    dispatch?.(
      state.tr
        .setSelection(TextSelection.near(state.doc.resolve(selection.to), 1))
        .setStoredMarks([])
        .setMeta('addToHistory', false),
    );
    return true;
  }
  if (!(selection instanceof TextSelection) || !selection.empty || selection.$from.parent.type.spec.code) return false;
  const marks = state.storedMarks ?? selection.$from.nodeBefore?.marks ?? selection.$from.marks();
  if (!marks.length) return false;
  const next = selection.$from.nodeAfter;
  // Inside a span, the arrow keeps its normal character movement. At a span's
  // edge, its first press enters plain typing at that same document position.
  if (next?.isText && marks.every((mark) => mark.isInSet(next.marks))) return false;
  dispatch?.(state.tr.setStoredMarks([]).setMeta('addToHistory', false));
  return true;
};

export function inlineNavigationPlugin(): Plugin {
  return new Plugin({
    props: {
      handleKeyDown(view, event) {
        if (
          event.key !== 'ArrowRight' ||
          event.ctrlKey ||
          event.metaKey ||
          event.altKey ||
          event.shiftKey ||
          event.isComposing ||
          event.keyCode === 229 ||
          view.composing ||
          !view.editable
        )
          return false;
        return exitInlineFormat(view.state, view.dispatch);
      },
    },
  });
}
