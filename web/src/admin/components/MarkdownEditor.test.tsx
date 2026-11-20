// @vitest-environment jsdom
import { act, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MarkdownEditor } from './MarkdownEditor';
import type { MathRequest } from './editor/nodeviews';

const mocks = vi.hoisted(() => ({ upload: vi.fn() }));
vi.mock('../lib/upload', () => ({ uploadPostImage: mocks.upload }));
vi.mock('../../lib/markdown', () => ({ renderMarkdown: async () => '' }));
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById('root')!);
  mocks.upload.mockReset();
  Object.defineProperty(Range.prototype, 'getClientRects', { configurable: true, value: () => [] });
  Object.defineProperty(Range.prototype, 'getBoundingClientRect', {
    configurable: true,
    value: () => ({ left: 0, right: 0, top: 0, bottom: 0, width: 0, height: 0 }),
  });
});
afterEach(async () => {
  await act(() => root.unmount());
});

function Editor({
  disabled = false,
  initial = '原文',
  onUploadingChange,
}: {
  disabled?: boolean;
  initial?: string;
  onUploadingChange?: (pending: boolean) => void;
}) {
  const [value, setValue] = useState(initial);
  return (
    <>
      <button onClick={() => setValue('上传时新增文字')}>修改内容</button>
      <MarkdownEditor value={value} onChange={setValue} disabled={disabled} onUploadingChange={onUploadingChange} />
      <output>{value}</output>
    </>
  );
}
function button(label: string) {
  return Array.from(document.querySelectorAll<HTMLButtonElement>('button')).find(
    (item) => item.getAttribute('aria-label') === label || item.textContent === label,
  )!;
}
async function source() {
  await act(() => button('源码').click());
  return document.querySelector<HTMLTextAreaElement>('textarea[aria-label="Markdown 源码"]')!;
}
function drop(files: File[]) {
  const event = new Event('drop', { bubbles: true, cancelable: true });
  Object.defineProperty(event, 'dataTransfer', { value: { files } });
  document.querySelector('[aria-label="所见即所得正文"]')!.dispatchEvent(event);
}
function output() {
  return document.querySelector('output')!.textContent!;
}
function typeSource(textarea: HTMLTextAreaElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!;
  setter.call(textarea, value);
  textarea.dispatchEvent(new Event('input', { bubbles: true }));
}

function selectAll() {
  document
    .querySelector('[aria-label="所见即所得正文"]')!
    .dispatchEvent(new KeyboardEvent('keydown', { key: 'a', ctrlKey: true, bubbles: true, cancelable: true }));
}

describe('own WYSIWYG Markdown editor', () => {
  it('switches the narrow split pane without rewriting source or losing the source field', async () => {
    await act(() => root.render(<Editor initial="原样保留" />));
    await act(() => button('双栏').click());
    const split = document.querySelector('.editor-source-split')!;
    const sourceField = split.querySelector('textarea')!;
    expect(button('编辑源码').getAttribute('aria-pressed')).toBe('true');
    await act(() => button('查看预览').click());
    expect(split.getAttribute('data-pane')).toBe('preview');
    expect(button('查看预览').getAttribute('aria-pressed')).toBe('true');
    expect(document.querySelector('.editor-surface')?.hasAttribute('data-preview-only')).toBe(true);
    await act(() => button('编辑源码').click());
    expect(split.querySelector('textarea')).toBe(sourceField);
    expect(sourceField.value).toBe('原样保留');
    expect(output()).toBe('原样保留');
  });

  it('highlight toolbar formats visual and source selections and survives mode switching', async () => {
    await act(() => root.render(<Editor />));
    await act(() => selectAll());
    await act(() => button('高亮').click());
    expect(output()).toBe('==原文==');
    expect(document.querySelector('.editor-document mark')?.textContent).toBe('原文');
    const textarea = await source();
    expect(textarea.value).toBe('==原文==');
    await act(() => {
      textarea.setSelectionRange(2, 4);
      button('加粗').click();
    });
    expect(output()).toBe('==**原文**==');
    await act(() => button('所见即所得').click());
    expect(
      document.querySelector('.editor-document mark strong')?.textContent ??
        document.querySelector('.editor-document strong mark')?.textContent,
    ).toBe('原文');
  });

  it('defaults to editable visual body and switches all modes without rewriting original source', async () => {
    const original = '<metadata>\ntitle: Title\nunknown: preserved\n</metadata>\n\n# Heading\n\n<div>custom</div>\n';
    const change = vi.fn();
    await act(() => root.render(<MarkdownEditor value={original} onChange={change} />));
    expect(document.querySelector('[contenteditable="true"]')?.textContent).toContain('Heading');
    expect(document.querySelector('[contenteditable="true"]')?.textContent).not.toContain('unknown:');
    expect(document.querySelector('iframe')).toBeNull();
    const textarea = await source();
    expect(textarea.value).toBe(original);
    await act(() => button('双栏').click());
    await act(() => button('所见即所得').click());
    expect(change).not.toHaveBeenCalled();
  });

  it('toolbar transactions preserve exact metadata and history undo restores original body', async () => {
    const prefix = '<metadata>\ntitle: old\ncustom: keep # comment\n</metadata>\n\n';
    await act(() => root.render(<Editor initial={prefix + '原文'} />));
    await act(() => selectAll());
    await act(() => button('加粗').click());
    expect(output()).toBe(prefix + '**原文**');
    await act(() => button('撤销').click());
    expect(output()).toBe(prefix + '原文');
  });

  it('invalid metadata stays raw and disables visual transformations without deleting it', async () => {
    const invalid = '<metadata>\ntags: {bad: map}\n</metadata>\nbody';
    const change = vi.fn();
    await act(() => root.render(<MarkdownEditor value={invalid} onChange={change} />));
    expect(document.querySelector('[role="alert"]')?.textContent).toContain('原文已保留');
    expect(button('加粗').disabled).toBe(true);
    expect(document.querySelector<HTMLTextAreaElement>('textarea[aria-label="Markdown 源码"]')!.value).toBe(invalid);
    await act(() => button('源码').click());
    expect(change).not.toHaveBeenCalled();
  });

  it('a replaced document stops a pending upload batch and reports its pending state', async () => {
    let finish!: (value: { url: string; key: string }) => void;
    const pending = vi.fn();
    mocks.upload
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finish = resolve;
          }),
      )
      .mockResolvedValueOnce({ url: 'https://cdn/second.png', key: 'second' });
    await act(() => root.render(<Editor onUploadingChange={pending} />));
    await act(() =>
      drop([new File([''], 'a[one].png', { type: 'image/png' }), new File([''], 'second.png', { type: 'image/png' })]),
    );
    expect(pending).toHaveBeenLastCalledWith(true);
    await act(() => button('修改内容').click());
    await act(async () => {
      finish({ url: 'https://cdn/first.png', key: 'first' });
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(output()).toContain('上传时新增文字');
    expect(output()).not.toContain('https://cdn/first.png');
    expect(output()).not.toContain('https://cdn/second.png');
    expect(mocks.upload).toHaveBeenCalledTimes(1);
    expect(document.querySelector('[role="alert"]')?.textContent).toContain('未插入');
    expect(pending).toHaveBeenLastCalledWith(false);
  });

  it('never writes completed uploads to an unmounted editor', async () => {
    let finish!: (value: { url: string; key: string }) => void;
    const change = vi.fn();
    mocks.upload.mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    await act(() => root.render(<MarkdownEditor value="body" onChange={change} />));
    await act(() => drop([new File([''], 'a.png', { type: 'image/png' })]));
    await act(() => root.render(<p>closed</p>));
    await act(() => finish({ url: '/uploads/a.png', key: 'a' }));
    expect(change).not.toHaveBeenCalled();
  });

  it('disabled editor blocks drag uploads and formatting', async () => {
    await act(() => root.render(<Editor disabled />));
    await act(() => drop([new File([''], 'a.png', { type: 'image/png' })]));
    expect(mocks.upload).not.toHaveBeenCalled();
    expect(button('加粗').disabled).toBe(true);
  });

  it('source image uploads retain metadata and earlier inserted images after cursor restoration', async () => {
    let finish!: (value: { url: string; key: string }) => void;
    const prefix = '<metadata>\ntitle: preserved\n</metadata>\n';
    mocks.upload.mockResolvedValueOnce({ url: '/uploads/first.png', key: 'first' }).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    await act(() => root.render(<Editor initial={prefix + 'body'} />));
    const textarea = await source();
    textarea.setSelectionRange(0, 0);
    const event = new Event('drop', { bubbles: true, cancelable: true });
    Object.defineProperty(event, 'dataTransfer', {
      value: {
        files: [
          new File([''], 'a[one].png', { type: 'image/png' }),
          new File([''], 'second.png', { type: 'image/png' }),
        ],
      },
    });
    await act(() => textarea.dispatchEvent(event));
    await act(async () => {
      await new Promise((resolve) => requestAnimationFrame(resolve));
    });
    await act(() => finish({ url: '/uploads/second.png', key: 'second' }));
    expect(output()).toContain(prefix);
    expect(output()).toContain('![a\\[one\\]](</uploads/first.png>)');
    expect(output()).toContain('![second](</uploads/second.png>)');
    expect(output()).toContain('body');
  });

  it('source indentation retains selected text and Shift+Tab unindents from the line start', async () => {
    await act(() => root.render(<Editor initial="first" />));
    const textarea = await source();
    textarea.setSelectionRange(1, 3);
    await act(() =>
      textarea.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true })),
    );
    expect(textarea.value).toBe('  first');
    textarea.setSelectionRange(3, 3);
    await act(() =>
      textarea.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true }),
      ),
    );
    expect(textarea.value).toBe('first');
  });

  it('ordinary text drops retain browser insertion behavior', async () => {
    await act(() => root.render(<Editor />));
    const textarea = await source();
    const event = new Event('drop', { bubbles: true, cancelable: true });
    Object.defineProperty(event, 'dataTransfer', { value: { files: [] } });
    await act(() => textarea.dispatchEvent(event));
    expect(event.defaultPrevented).toBe(false);
  });

  it('source toolbar moves a default metadata cursor into body and rejects a header selection', async () => {
    const prefix = '<metadata>\ntitle: keep\n</metadata>\n';
    await act(() => root.render(<Editor initial={prefix + 'body'} />));
    const textarea = await source();
    textarea.setSelectionRange(0, 0);
    await act(() => button('加粗').click());
    expect(output()).toBe(prefix + '**加粗文字**body');
    textarea.setSelectionRange(0, prefix.length + 1);
    const before = output();
    await act(() => button('引用').click());
    expect(output()).toBe(before);
    expect(document.querySelector('[role="alert"]')?.textContent).toContain('请选择元数据之后');
  });

  it('source math request maps subsequent edits and does not replace another current selection', async () => {
    let request!: MathRequest;
    function WithMath() {
      const [value, setValue] = useState('before after');
      return (
        <>
          <MarkdownEditor
            value={value}
            onChange={setValue}
            onRequestMath={(next) => {
              request = next;
            }}
          />
          <output>{value}</output>
        </>
      );
    }
    await act(() => root.render(<WithMath />));
    const textarea = await source();
    textarea.setSelectionRange(7, 7);
    await act(() => button('公式').click());
    await act(() => typeSource(textarea, 'NEW before after'));
    textarea.setSelectionRange(0, 3);
    await act(() => request.onSubmit('x^2'));
    expect(output()).toBe('NEW before $x^2$after');
  });

  it('visual math request cannot apply to a document replaced while the dialog is open', async () => {
    let request!: MathRequest;
    const change = vi.fn();
    await act(() =>
      root.render(
        <MarkdownEditor
          value="old"
          onChange={change}
          onRequestMath={(next) => {
            request = next;
          }}
        />,
      ),
    );
    await act(() => button('公式').click());
    await act(() =>
      root.render(
        <MarkdownEditor
          value="replacement"
          onChange={change}
          onRequestMath={(next) => {
            request = next;
          }}
        />,
      ),
    );
    await act(() => request.onSubmit('stale'));
    expect(change).not.toHaveBeenCalled();
  });

  it('a source link dialog retains selected body after metadata changes its prefix length', async () => {
    function WithMetadata() {
      const [value, setValue] = useState('<metadata>\ntitle: a\n</metadata>\nselected rest');
      return (
        <>
          <button onClick={() => setValue((current) => current.replace('title: a', 'title: much longer title'))}>
            修改元信息
          </button>
          <MarkdownEditor value={value} onChange={setValue} />
          <output>{value}</output>
        </>
      );
    }
    await act(() => root.render(<WithMetadata />));
    const textarea = await source();
    const start = textarea.value.indexOf('selected');
    textarea.setSelectionRange(start, start + 8);
    await act(() => button('链接').click());
    await act(() => button('修改元信息').click());
    const input = document.querySelector<HTMLInputElement>('input[aria-label="地址"]')!;
    await act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, '/target');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(() => button('确定').click());
    expect(output()).toBe('<metadata>\ntitle: much longer title\n</metadata>\n[selected](/target) rest');
  });

  it('URL input rejects active schemes without changing Markdown', async () => {
    await act(() => root.render(<Editor />));
    await act(() => selectAll());
    await act(() => button('链接').click());
    const input = document.querySelector<HTMLInputElement>('input[aria-label="地址"]')!;
    await act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'javascript:alert(1)');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(() => button('确定').click());
    expect(output()).toBe('原文');
    expect(document.querySelector('[role="alert"]')?.textContent).toContain('http(s)');
    await act(() => button('取消').click());
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });

  it('source input and formatting support toolbar and keyboard undo/redo across split mode', async () => {
    await act(() => root.render(<Editor initial="old" />));
    const textarea = await source();
    expect(button('撤销').disabled).toBe(true);
    await act(() => typeSource(textarea, 'new'));
    expect(button('撤销').disabled).toBe(false);
    await act(() =>
      textarea.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true, cancelable: true }),
      ),
    );
    expect(output()).toBe('old');
    await act(() => button('重做').click());
    expect(output()).toBe('new');
    textarea.setSelectionRange(0, 3);
    await act(() => button('加粗').click());
    expect(output()).toBe('**new**');
    await act(() => button('双栏').click());
    expect(output()).toBe('**new**');
    await act(() => button('撤销').click());
    expect(output()).toBe('new');
    await act(() =>
      textarea.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, shiftKey: true, bubbles: true, cancelable: true }),
      ),
    );
    expect(output()).toBe('**new**');
  });

  it('source history retains newer sidebar metadata when undoing earlier body input', async () => {
    function WithMetadata() {
      const [value, setValue] = useState('<metadata>\ntitle: old\n</metadata>\nbody');
      return (
        <>
          <button onClick={() => setValue((current) => current.replace('title: old', 'title: latest title'))}>
            侧栏更新
          </button>
          <MarkdownEditor value={value} onChange={setValue} />
          <output>{value}</output>
        </>
      );
    }
    await act(() => root.render(<WithMetadata />));
    const textarea = await source();
    await act(() => typeSource(textarea, textarea.value + ' edited'));
    await act(() => button('侧栏更新').click());
    await act(() => button('撤销').click());
    expect(output()).toBe('<metadata>\ntitle: latest title\n</metadata>\nbody');
    await act(() => button('重做').click());
    expect(output()).toBe('<metadata>\ntitle: latest title\n</metadata>\nbody edited');
  });

  it('a complete external body replacement clears source history', async () => {
    await act(() => root.render(<Editor />));
    const textarea = await source();
    await act(() => typeSource(textarea, 'edited source'));
    await act(() => button('修改内容').click());
    expect(button('撤销').disabled).toBe(true);
    await act(() =>
      textarea.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true, cancelable: true }),
      ),
    );
    expect(output()).toBe('上传时新增文字');
  });

  it('floating selection tools hide on blur and return on editor focus', async () => {
    await act(() => root.render(<Editor />));
    const editor = document.querySelector<HTMLElement>('[aria-label="所见即所得正文"]')!;
    await act(() => {
      editor.focus();
      selectAll();
    });
    expect(document.querySelector('[aria-label="选中文本快捷格式"]')).not.toBeNull();
    await act(() => button('修改内容').focus());
    expect(document.querySelector('[aria-label="选中文本快捷格式"]')).toBeNull();
    await act(() => editor.focus());
    expect(document.querySelector('[aria-label="选中文本快捷格式"]')).not.toBeNull();
  });
});
