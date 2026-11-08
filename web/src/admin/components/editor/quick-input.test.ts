// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EditorState, TextSelection } from 'prosemirror-state';
import { EditorView } from 'prosemirror-view';
import { undo } from 'prosemirror-history';
import { editorSchema as schema } from './schema';
import { editorPlugins } from './commands';
import { MarkdownDocument } from './codec';
import { quickInputPlugin } from './quick-input';

let view: EditorView | null;
beforeEach(() => {
  document.body.innerHTML = '<button id="outside">Outside</button><div id="editor"></div>';
  Object.defineProperty(Range.prototype, 'getClientRects', { configurable: true, value: () => [] });
  Object.defineProperty(Range.prototype, 'getBoundingClientRect', {
    configurable: true,
    value: () => new DOMRect(20, 30, 1, 20),
  });
  vi.spyOn(window, 'scrollBy').mockImplementation(() => {});
});
afterEach(() => {
  view?.destroy();
  view = null;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

function editor(text: string, enabled: () => boolean = () => true, type = 'paragraph') {
  const doc = schema.nodes.doc.create(null, schema.nodes[type].create(null, text ? schema.text(text) : null));
  view = new EditorView(document.getElementById('editor')!, {
    state: EditorState.create({ schema, doc, plugins: [quickInputPlugin(enabled), ...editorPlugins()] }),
  });
  view.dispatch(view.state.tr.setSelection(TextSelection.atEnd(view.state.doc)));
  view.focus();
  return view;
}
function key(key: string, init: KeyboardEventInit = {}) {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init });
  view!.dom.dispatchEvent(event);
  return event;
}
function source() {
  return new MarkdownDocument('').serialize(view!.state.doc);
}
function menu() {
  return document.querySelector('[aria-label="快速块样式"]');
}
function choice(label: string) {
  return Array.from(document.querySelectorAll<HTMLButtonElement>('[role="option"]')).find((option) =>
    option.textContent?.startsWith(label),
  )!;
}
async function settled() {
  await Promise.resolve();
  await Promise.resolve();
}

describe('Enter quick Markdown formatting', () => {
  it.each([1, 2, 3, 4, 5, 6])('converts a level %i heading, and undo restores the literal marker once', (level) => {
    editor(`${'#'.repeat(level)} 标题`);
    key('Enter');
    expect(view!.state.doc.firstChild?.type.name).toBe('heading');
    expect(view!.state.doc.firstChild?.attrs.level).toBe(level);
    expect(view!.state.doc.textContent).toBe('标题');
    expect(undo(view!.state, view!.dispatch)).toBe(true);
    expect(view!.state.doc.firstChild?.type.name).toBe('paragraph');
    expect(view!.state.doc.textContent).toBe(`${'#'.repeat(level)} 标题`);
  });

  it('bare heading/list markers open empty blocks and filled lists retain inline Markdown', () => {
    editor('##');
    key('Enter');
    expect(view!.state.doc.firstChild?.type.name).toBe('heading');
    expect(view!.state.doc.textContent).toBe('');
    view!.destroy();
    view = null;
    editor('- **内容**');
    key('Enter');
    expect(view!.state.doc.firstChild?.type.name).toBe('bullet_list');
    expect(source()).toContain('- **内容**');
    view!.destroy();
    view = null;
    editor('-');
    key('Enter');
    expect(view!.state.doc.firstChild?.firstChild?.firstChild?.type.name).toBe('paragraph');
    expect(view!.state.doc.textContent).toBe('');
  });

  it.each([
    ['**内容**', 'strong', '**内容**'],
    ['--内容--', 'strike', '~~内容~~'],
    ['==内容==', 'highlight', '==内容=='],
    ['`内容`', 'code', '`内容`'],
  ])('converts %s to actual inline marks and roundtrips', (input, mark, expected) => {
    editor(input);
    key('Enter');
    expect(view!.state.doc.firstChild?.firstChild?.marks.map((item) => item.type.name)).toContain(mark);
    expect(source()).toBe(expected);
    undo(view!.state, view!.dispatch);
    expect(view!.state.doc.textContent).toBe(input);
  });

  it.each([
    ['**', 'strong'],
    ['--', 'strike'],
    ['==', 'highlight'],
    ['`', 'code'],
  ])('bare %s continues typing in %s mode', (input, mark) => {
    editor(input);
    key('Enter');
    expect(view!.state.doc.textContent).toBe('');
    expect(view!.state.storedMarks?.map((item) => item.type.name)).toContain(mark);
    view!.dispatch(view!.state.tr.insertText('继续写作'));
    expect(view!.state.doc.firstChild?.firstChild?.marks.map((item) => item.type.name)).toContain(mark);
    expect(source()).not.toBe('继续写作');
  });

  it.each([
    ['```', ''],
    ['```rust', 'rust'],
    ['```[rust]', 'rust'],
    ['```[code]', 'code'],
  ])('opens a code block for %s', (input, language) => {
    editor(input);
    key('Enter');
    expect(view!.state.doc.firstChild?.type.name).toBe('code_block');
    expect(view!.state.doc.firstChild?.attrs.language).toBe(language);
    undo(view!.state, view!.dispatch);
    expect(view!.state.doc.textContent).toBe(input);
  });

  it('does not treat IME confirmation, code blocks, escapes or thematic rules as shortcuts', () => {
    editor('## 标题');
    key('Enter', { isComposing: true });
    expect(view!.state.doc.firstChild?.type.name).toBe('paragraph');
    expect(view!.state.doc.textContent).toBe('## 标题');
    view!.destroy();
    view = null;
    editor('**code**', () => true, 'code_block');
    key('Enter');
    expect(view!.state.doc.firstChild?.type.name).toBe('code_block');
    expect(view!.state.doc.textContent).toContain('**code**');
    view!.destroy();
    view = null;
    editor('\\**literal**');
    key('Enter');
    expect(view!.state.doc.textContent).toBe('\\**literal**');
    expect(view!.state.doc.firstChild?.firstChild?.marks).toEqual([]);
    view!.destroy();
    view = null;
    editor('---');
    key('Enter');
    expect(view!.state.doc.textContent).toBe('---');
  });

  it.each([{ isComposing: true }, { keyCode: 229 }])(
    'leaves mixed inline shortcuts literal during IME confirmation (%j)',
    (init) => {
      const input = '中文 **加粗** 与 `代码`';
      editor(input);
      key('Enter', init);
      expect(view!.state.doc.textContent).toBe(input);
      expect(view!.dom.querySelector('strong,code')).toBeNull();
    },
  );

  it('keeps mixed shortcuts literal while the visual editor is inactive', () => {
    const input = '中文 **加粗** 与 `代码`';
    editor(input, () => false);
    key('Enter');
    expect(view!.state.doc.textContent).toBe(input);
    expect(view!.dom.querySelector('strong,code')).toBeNull();
  });
});

describe('slash block menu', () => {
  it('opens at paragraph start, filters by query, and keyboard choice is one undoable edit', async () => {
    editor('/');
    await settled();
    expect(menu()).not.toBeNull();
    view!.dispatch(view!.state.tr.insertText('h2'));
    expect(document.querySelectorAll('[role="option"]')).toHaveLength(1);
    key('Enter');
    expect(menu()).toBeNull();
    expect(view!.state.doc.firstChild?.type.name).toBe('heading');
    expect(view!.state.doc.firstChild?.attrs.level).toBe(2);
    expect(view!.state.doc.textContent).toBe('');
    undo(view!.state, view!.dispatch);
    expect(view!.state.doc.textContent).toBe('/h2');
  });

  it('supports arrows, Escape cancellation and pointer choice without losing focus', async () => {
    editor('/');
    await settled();
    key('ArrowDown');
    expect(document.querySelector('[role="option"][aria-selected="true"]')?.textContent).toContain('1 级标题');
    key('ArrowUp');
    expect(document.querySelector('[role="option"][aria-selected="true"]')?.textContent).toContain('正文');
    key('Escape');
    expect(menu()).toBeNull();
    expect(view!.state.doc.textContent).toBe('/');
    view!.dispatch(view!.state.tr.delete(1, 2));
    view!.dispatch(view!.state.tr.insertText('/code'));
    choice('代码块').dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
    choice('代码块').click();
    expect(view!.state.doc.firstChild?.type.name).toBe('code_block');
    expect(menu()).toBeNull();
    expect(view!.hasFocus()).toBe(true);
  });

  it('does not open for slash inside text and closes immediately when disabled or mode changes', async () => {
    let enabled = true;
    editor('text/', () => enabled);
    await settled();
    expect(menu()).toBeNull();
    view!.dispatch(view!.state.tr.delete(1, view!.state.doc.content.size - 1).insertText('/'));
    expect(menu()).not.toBeNull();
    enabled = false;
    view!.setProps({ editable: () => false });
    expect(menu()).toBeNull();
    key('Enter');
    expect(view!.state.doc.firstChild?.type.name).toBe('paragraph');
    view!.setProps({ editable: () => true });
    expect(menu()).toBeNull();
  });

  it('temporarily hides during IME composition and resumes a Chinese menu query afterwards', async () => {
    editor('/');
    await settled();
    expect(menu()).not.toBeNull();
    view!.dom.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
    expect(menu()).toBeNull();
    view!.dispatch(view!.state.tr.insertText('标题'));
    key('Enter', { isComposing: true });
    expect(view!.state.doc.textContent).toBe('/标题');
    vi.useFakeTimers();
    view!.dom.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true }));
    await settled();
    expect(menu()).not.toBeNull();
    expect(document.querySelectorAll('[role="option"]')).toHaveLength(6);
    key('Enter');
    expect(view!.state.doc.firstChild?.type.name).toBe('paragraph');
    await vi.advanceTimersByTimeAsync(500);
    key('Enter');
    expect(view!.state.doc.firstChild?.type.name).toBe('heading');
  });

  it('keeps the popup within a narrow viewport and cleans up its portal on unmount', async () => {
    vi.stubGlobal(
      'visualViewport',
      Object.assign(new EventTarget(), { width: 250, height: 300, offsetLeft: 0, offsetTop: 0 }),
    );
    editor('/');
    vi.spyOn(view!, 'coordsAtPos').mockReturnValue({ left: 240, right: 241, top: 260, bottom: 280 });
    view!.dispatch(view!.state.tr);
    await settled();
    const popup = menu() as HTMLElement;
    const left = Number.parseFloat(popup.style.left),
      width = Number.parseFloat(popup.style.width);
    expect(left).toBeGreaterThanOrEqual(8);
    expect(left + width).toBeLessThanOrEqual(242);
    expect(Number.parseFloat(popup.style.top)).toBeLessThan(260);
    view!.destroy();
    view = null;
    expect(menu()).toBeNull();
  });
});
