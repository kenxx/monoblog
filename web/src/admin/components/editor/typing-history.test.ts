// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EditorState, TextSelection } from 'prosemirror-state';
import { EditorView } from 'prosemirror-view';
import { closeHistory, redo, undo } from 'prosemirror-history';
import { editorPlugins } from './commands';
import { editorSchema as schema } from './schema';
import { quickInputPlugin } from './quick-input';

let view: EditorView | null = null;
beforeEach(() => {
  document.body.innerHTML = '<div id="editor"></div>';
  Object.defineProperty(Range.prototype, 'getClientRects', { configurable: true, value: () => [] });
  Object.defineProperty(Range.prototype, 'getBoundingClientRect', { configurable: true, value: () => new DOMRect() });
  vi.spyOn(window, 'scrollBy').mockImplementation(() => {});
});
afterEach(() => {
  view?.destroy();
  view = null;
  vi.restoreAllMocks();
});
function editor(text: string) {
  view = new EditorView(document.getElementById('editor')!, {
    state: EditorState.create({
      schema,
      doc: schema.nodes.doc.create(null, schema.nodes.paragraph.create(null, schema.text(text))),
      plugins: [quickInputPlugin(), ...editorPlugins()],
    }),
  });
  view.dispatch(view.state.tr.setSelection(TextSelection.atEnd(view.state.doc)));
  view.dom.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
  return view;
}
function modes() {
  return view!.state.storedMarks?.map((mark) => mark.type.name);
}

describe('typing mode in history selection bookmarks', () => {
  it.each([
    ['**', 'strong'],
    ['--', 'strike'],
    ['==', 'highlight'],
    ['`', 'code'],
  ])('redo restores bare %s and continued %s input without placeholder content', (literal, name) => {
    const view = editor(literal);
    expect(view.state.doc.textContent).toBe('');
    expect(modes()).toEqual([name]);
    expect(undo(view.state, view.dispatch)).toBe(true);
    expect(view.state.doc.textContent).toBe(literal);
    expect(modes() ?? []).not.toContain(name);
    expect(redo(view.state, view.dispatch)).toBe(true);
    expect(view.state.doc.textContent).toBe('');
    expect(modes()).toEqual([name]);
    view.dispatch(view.state.tr.insertText('继续'));
    expect(view.state.doc.firstChild?.firstChild?.marks.map((mark) => mark.type.name)).toEqual([name]);
    expect(view.state.doc.toJSON()).not.toHaveProperty('typingMarks');
  });

  it('keyboard history and native beforeinput history share the same restored typing mode', () => {
    const view = editor('**');
    view.dom.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true, cancelable: true }));
    expect(view.state.doc.textContent).toBe('**');
    view.dom.dispatchEvent(
      new InputEvent('beforeinput', { inputType: 'historyRedo', bubbles: true, cancelable: true }),
    );
    expect(view.state.doc.textContent).toBe('');
    expect(modes()).toEqual(['strong']);
  });

  it('undoing a later distinct typing event restores the empty paragraph typing mode', () => {
    const view = editor('==');
    view.dispatch(closeHistory(view.state.tr.insertText('内容')));
    expect(undo(view.state, view.dispatch)).toBe(true);
    expect(view.state.doc.textContent).toBe('');
    expect(modes()).toEqual(['highlight']);
    expect(undo(view.state, view.dispatch)).toBe(true);
    expect(view.state.doc.textContent).toBe('==');
    expect(redo(view.state, view.dispatch)).toBe(true);
    expect(modes()).toEqual(['highlight']);
    expect(redo(view.state, view.dispatch)).toBe(true);
    expect(view.state.doc.textContent).toBe('内容');
  });

  it('does not restore completed code marks into following ordinary text', () => {
    const view = editor('前面 `code`');
    expect(modes()).toEqual([]);
    undo(view.state, view.dispatch);
    redo(view.state, view.dispatch);
    expect(modes()).toEqual([]);
    view.dispatch(view.state.tr.insertText(' 后面'));
    expect(view.state.doc.firstChild?.lastChild?.marks).toEqual([]);
    expect(view.state.doc.textContent).toBe('前面 code 后面');
  });

  it('an explicit cursor change leaves the old mode and clears its bookmark', () => {
    const view = editor('**');
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, 1)));
    expect(modes()).toBeUndefined();
    undo(view.state, view.dispatch);
    redo(view.state, view.dispatch);
    expect(modes()).toBeUndefined();
    view.dispatch(view.state.tr.insertText('plain'));
    expect(view.state.doc.firstChild?.firstChild?.marks).toEqual([]);
  });

  it('restores different modes in different history events without confusing identical empty documents', () => {
    const view = editor('**');
    view.dispatch(closeHistory(view.state.tr.setStoredMarks([]).insertText('==')));
    view.dom.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    expect(modes()).toEqual(['highlight']);
    undo(view.state, view.dispatch);
    expect(view.state.doc.textContent).toBe('==');
    undo(view.state, view.dispatch);
    expect(modes()).toEqual(['strong']);
    undo(view.state, view.dispatch);
    expect(view.state.doc.textContent).toBe('**');
    redo(view.state, view.dispatch);
    expect(modes()).toEqual(['strong']);
    redo(view.state, view.dispatch);
    redo(view.state, view.dispatch);
    expect(modes()).toEqual(['highlight']);
  });
});
