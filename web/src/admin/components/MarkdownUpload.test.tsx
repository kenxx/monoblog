// @vitest-environment jsdom
import { act, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MarkdownEditor } from './MarkdownEditor';

const mocks = vi.hoisted(() => ({ upload: vi.fn() }));
vi.mock('../lib/upload', () => ({ uploadPostImage: mocks.upload }));
vi.mock('../../lib/markdown', () => ({ renderMarkdown: async () => '' }));
let root: ReturnType<typeof createRoot>;
let finish: (value: { url: string; key: string }) => void;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById('root')!);
  mocks.upload.mockReset().mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  Object.defineProperty(Range.prototype, 'getClientRects', { configurable: true, value: () => [] });
  Object.defineProperty(Range.prototype, 'getBoundingClientRect', { configurable: true, value: () => new DOMRect() });
  vi.spyOn(window, 'scrollBy').mockImplementation(() => {});
});
afterEach(async () => {
  await act(() => root.unmount());
  vi.restoreAllMocks();
});

function Editor({ initial = '保留正文', disabled = false }: { initial?: string; disabled?: boolean }) {
  const [value, setValue] = useState(initial);
  return (
    <>
      <button onClick={() => setValue('另一篇正文')}>替换正文</button>
      <button onClick={() => setValue((text) => text.replace('title: old', 'title: longer title'))}>更新元信息</button>
      <MarkdownEditor value={value} onChange={setValue} disabled={disabled} />
      <output>{value}</output>
    </>
  );
}
function button(label: string) {
  return [...document.querySelectorAll<HTMLButtonElement>('button')].find(
    (item) => item.getAttribute('aria-label') === label || item.textContent === label,
  )!;
}
function visual() {
  return document.querySelector<HTMLElement>('[aria-label="所见即所得正文"]')!;
}
function textarea() {
  return document.querySelector<HTMLTextAreaElement>('[aria-label="Markdown 源码"]')!;
}
function output() {
  return document.querySelector('output')!.textContent!;
}
async function mount(source: boolean, initial?: string) {
  await act(() => root.render(<Editor initial={initial} />));
  if (source) await act(() => button('源码').click());
}
function selectAll(source: boolean) {
  if (source) textarea().setSelectionRange(0, textarea().value.length);
  else
    visual().dispatchEvent(new KeyboardEvent('keydown', { key: 'a', ctrlKey: true, bubbles: true, cancelable: true }));
}
function paste(text: string) {
  const event = new Event('paste', { bubbles: true, cancelable: true });
  Object.defineProperty(event, 'clipboardData', {
    value: { files: [], getData: (type: string) => (type === 'text/plain' ? text : '') },
  });
  visual().dispatchEvent(event);
}
function sourceEdit(value: string) {
  const ta = textarea();
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(ta, value);
  ta.dispatchEvent(new Event('input', { bubbles: true }));
}
function visualSelection(from: number, to: number) {
  const editor = visual();
  editor.focus();
  const text = editor.querySelector('p')!.firstChild!;
  const range = document.createRange();
  range.setStart(text, from);
  range.setEnd(text, to);
  window.getSelection()!.removeAllRanges();
  window.getSelection()!.addRange(range);
  document.dispatchEvent(new Event('selectionchange'));
}
async function drop(source: boolean, names = ['first.png']) {
  const event = new Event('drop', { bubbles: true, cancelable: true });
  Object.defineProperty(event, 'dataTransfer', {
    value: { files: names.map((name) => new File([''], name, { type: 'image/png' })) },
  });
  await act(() => (source ? textarea() : visual()).dispatchEvent(event));
}
async function complete() {
  await act(async () => {
    finish({ url: '/uploads/first.png', key: 'first' });
    await Promise.resolve();
  });
}

describe.each([false, true])('pending upload selection in source=%s', (source) => {
  it('keeps later selected text and inserts at the original position', async () => {
    await mount(source);
    if (source) textarea().setSelectionRange(0, 0);
    await drop(source);
    await act(() => selectAll(source));
    await complete();
    expect(output()).toContain('保留正文');
    expect(output()).toContain('/uploads/first.png');
    expect(output().indexOf('/uploads/first.png')).toBeLessThan(output().indexOf('保留正文'));
  });

  it('maps its insertion point after ongoing typing without using a later selection', async () => {
    await mount(source);
    if (source) textarea().setSelectionRange(0, 0);
    await drop(source);
    await act(() => (source ? sourceEdit('新增保留正文') : paste('新增')));
    await act(() => selectAll(source));
    await complete();
    expect(output()).toContain('新增');
    expect(output()).toContain('保留正文');
    expect(output().indexOf('新增')).toBeLessThan(output().indexOf('/uploads/first.png'));
    expect(output().indexOf('/uploads/first.png')).toBeLessThan(output().indexOf('保留正文'));
  });

  it('does not replace captured text that was edited during the upload', async () => {
    await mount(source);
    await act(() => selectAll(source));
    await drop(source);
    await act(() => (source ? sourceEdit('用户的新内容') : paste('用户的新内容')));
    await complete();
    expect(output()).toBe('用户的新内容');
    expect(document.querySelector('[role="alert"]')?.textContent).toContain('未插入');
  });

  it('cannot write into an externally replaced document', async () => {
    await mount(source);
    await drop(source);
    await act(() => button('替换正文').click());
    await complete();
    expect(output()).toBe('另一篇正文');
  });

  it('cancels when switching coordinate systems even if the original mode is restored', async () => {
    await mount(source);
    await drop(source);
    await act(() => button(source ? '所见即所得' : '源码').click());
    await act(() => button(source ? '源码' : '所见即所得').click());
    await act(() => selectAll(source));
    await complete();
    expect(output()).toBe('保留正文');
  });

  it('inserts a batch consecutively and does not remove a later selection', async () => {
    mocks.upload.mockResolvedValueOnce({ url: '/uploads/second.png', key: 'second' });
    await mount(source);
    if (source) textarea().setSelectionRange(0, 0);
    await drop(source, ['first.png', 'second.png']);
    await act(() => selectAll(source));
    await complete();
    expect(output()).toContain('保留正文');
    expect(output().indexOf('/uploads/first.png')).toBeLessThan(output().indexOf('/uploads/second.png'));
    expect(output().indexOf('/uploads/second.png')).toBeLessThan(output().indexOf('保留正文'));
  });

  it('keeps metadata-only updates while the original body insertion remains valid', async () => {
    const prefix = '<metadata>\ntitle: old\n</metadata>\n\n';
    await mount(source, prefix + '保留正文');
    if (source) textarea().setSelectionRange(prefix.length, prefix.length);
    await drop(source);
    await act(() => button('更新元信息').click());
    await complete();
    expect(output()).toContain('title: longer title');
    expect(output()).toContain('保留正文');
    expect(output()).toContain('/uploads/first.png');
  });

  it('keeps the intended original replacement when that text is unchanged', async () => {
    await mount(source);
    await act(() => selectAll(source));
    await drop(source);
    if (source) textarea().setSelectionRange(textarea().value.length, textarea().value.length);
    await complete();
    expect(output()).toContain('/uploads/first.png');
    expect(output()).not.toContain('保留正文');
  });

  it('does not extend a captured replacement over text typed immediately after it', async () => {
    await mount(source);
    await act(() => (source ? textarea().setSelectionRange(0, 2) : visualSelection(0, 2)));
    await drop(source);
    await act(() => {
      if (source) sourceEdit('保留新增正文');
      else {
        visualSelection(2, 2);
        paste('新增');
      }
    });
    await complete();
    expect(output()).toContain('/uploads/first.png');
    expect(output()).toContain('新增正文');
    expect(output()).not.toContain('保留');
  });
});

describe('upload lifetime', () => {
  it('maps the upload through automatic inline formatting while retaining later selections', async () => {
    await mount(false);
    await drop(false);
    await act(() => paste('**新增**'));
    expect(visual().querySelector('strong')?.textContent).toBe('新增');
    await act(() => selectAll(false));
    await complete();
    const paragraph = visual().querySelector('p')!;
    const image = paragraph.querySelector('img')!;
    const before = document.createRange();
    before.selectNodeContents(paragraph);
    before.setEndBefore(image);
    const after = document.createRange();
    after.selectNodeContents(paragraph);
    after.setStartAfter(image);
    expect(before.toString()).toBe('新增');
    expect(after.toString()).toBe('保留正文');
    expect(output()).toContain('/uploads/first.png');
    expect(visual().querySelector('strong')?.textContent).toBe('新增');
  });

  it('cancelled disabled uploads stay cancelled after re-enabling', async () => {
    await mount(false);
    await drop(false);
    await act(() => root.render(<Editor disabled />));
    await act(() => root.render(<Editor />));
    await complete();
    expect(output()).toBe('保留正文');
  });

  it('source and split modes share the same mapped source insertion position', async () => {
    await mount(true);
    textarea().setSelectionRange(0, 0);
    await drop(true);
    await act(() => button('双栏').click());
    textarea().setSelectionRange(0, textarea().value.length);
    await complete();
    expect(output()).toContain('保留正文');
    expect(output()).toContain('/uploads/first.png');
  });
});
