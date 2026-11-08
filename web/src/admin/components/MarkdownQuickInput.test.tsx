// @vitest-environment jsdom
import { act, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MarkdownEditor } from './MarkdownEditor';

vi.mock('../../lib/markdown', () => ({ renderMarkdown: async () => '' }));
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById('root')!);
  Object.defineProperty(Range.prototype, 'getClientRects', { configurable: true, value: () => [] });
  Object.defineProperty(Range.prototype, 'getBoundingClientRect', {
    configurable: true,
    value: () => new DOMRect(20, 20, 1, 20),
  });
  vi.spyOn(window, 'scrollBy').mockImplementation(() => {});
});
afterEach(async () => {
  await act(() => root.unmount());
  vi.restoreAllMocks();
});

function button(label: string) {
  return [...document.querySelectorAll<HTMLButtonElement>('button')].find(
    (item) => item.getAttribute('aria-label') === label || item.textContent === label,
  )!;
}
function doc() {
  return document.querySelector<HTMLElement>('[aria-label="所见即所得正文"]')!;
}
function menu() {
  return document.querySelector('[aria-label="快速块样式"]');
}
function paste(text: string) {
  const event = new Event('paste', { bubbles: true, cancelable: true });
  Object.defineProperty(event, 'clipboardData', {
    value: { files: [], getData: (type: string) => (type === 'text/plain' ? text : '') },
  });
  doc().dispatchEvent(event);
}
function key(key: string) {
  doc().dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
}

describe('quick input in the controlled Markdown editor', () => {
  it('immediate inline conversion and undo retain exact metadata', async () => {
    const prefix = '<metadata>\ntitle: keep\nunknown: retained # comment\n</metadata>\n\n';
    function Controlled() {
      const [value, setValue] = useState(prefix);
      return (
        <>
          <MarkdownEditor value={value} onChange={setValue} />
          <output>{value}</output>
        </>
      );
    }
    await act(() => root.render(<Controlled />));
    await act(() => {
      doc().focus();
      paste('**继续写作**');
    });
    expect(document.querySelector('output')!.textContent).toBe(prefix + '**继续写作**');
    await act(() => button('撤销').click());
    expect(document.querySelector('output')!.textContent).toContain('\\*\\*继续写作\\*\\*');
    expect(document.querySelector('output')!.textContent).toContain(prefix);
  });

  it('bare mark mode survives controlled content synchronization', async () => {
    function Controlled() {
      const [value, setValue] = useState('');
      return (
        <>
          <MarkdownEditor value={value} onChange={setValue} />
          <output>{value}</output>
        </>
      );
    }
    await act(() => root.render(<Controlled />));
    await act(() => {
      doc().focus();
      paste('**');
      key('Enter');
    });
    expect(document.querySelector('output')!.textContent).toBe('');
    expect(button('加粗').getAttribute('aria-pressed')).toBe('true');
    await act(() => button('撤销').click());
    expect(document.querySelector('output')!.textContent).toBe('\\*\\*');
  });

  it('formats mixed inline shortcuts, retains metadata and roundtrips through source with undo/redo', async () => {
    const prefix = '<metadata>\ntitle: keep\nunknown: retained # comment\n</metadata>\n\n';
    const literal = '各种**测试1**，~~测试2~~，`测试3`，-测试4-，*测试5*，==重点==，--别名--';
    function Controlled() {
      const [value, setValue] = useState(prefix);
      return (
        <>
          <MarkdownEditor value={value} onChange={setValue} />
          <output>{value}</output>
        </>
      );
    }
    await act(() => root.render(<Controlled />));
    await act(() => {
      doc().focus();
      paste(literal);
    });
    expect(doc().querySelector('strong')?.textContent).toBe('测试1');
    expect([...doc().querySelectorAll('del')].map((node) => node.textContent)).toEqual(['测试2', '测试4', '别名']);
    expect(doc().querySelector('code')?.textContent).toBe('测试3');
    expect(doc().querySelector('em')?.textContent).toBe('测试5');
    expect(doc().querySelector('mark')?.textContent).toBe('重点');
    expect(doc().textContent).toContain('测试4');
    const formatted = document.querySelector('output')!.textContent;
    expect(formatted).toContain(prefix);
    await act(() => button('源码').click());
    expect(document.querySelector<HTMLTextAreaElement>('[aria-label="Markdown 源码"]')!.value).toBe(formatted);
    await act(() => button('所见即所得').click());
    expect(document.querySelector('output')!.textContent).toBe(formatted);
    await act(() => button('撤销').click());
    expect(doc().textContent).toBe(literal);
    expect(doc().querySelector('strong,del,code,em,mark')).toBeNull();
    expect(document.querySelector('output')!.textContent).toContain(prefix);
    await act(() => button('重做').click());
    expect(document.querySelector('output')!.textContent).toBe(formatted);
  });

  it('keeps plain text pasted after completed inline code outside the code mark', async () => {
    function Controlled() {
      const [value, setValue] = useState('');
      return <MarkdownEditor value={value} onChange={setValue} />;
    }
    await act(() => root.render(<Controlled />));
    await act(() => {
      doc().focus();
      paste('前面 `code`');
      paste(' 后面');
    });
    expect(doc().querySelector('code')?.textContent).toBe('code');
    expect(doc().textContent).toBe('前面 code 后面');
  });

  it('plain paste follows a bare mark typing mode across multiple lines', async () => {
    function Controlled() {
      const [value, setValue] = useState('');
      return <MarkdownEditor value={value} onChange={setValue} />;
    }
    await act(() => root.render(<Controlled />));
    await act(() => {
      doc().focus();
      paste('**');
      key('Enter');
      paste('第一行\n第二行');
    });
    expect([...doc().querySelectorAll('strong')].map((node) => node.textContent)).toEqual(['第一行', '第二行']);
  });

  it('keeps the latest metadata when undoing a body shortcut after a metadata update', async () => {
    const prefix = '<metadata>\ntitle: keep\nunknown: retained # comment\n</metadata>\n\n';
    function Controlled() {
      const [value, setValue] = useState(prefix);
      return (
        <>
          <button onClick={() => setValue((old) => old.replace('title: keep', 'title: changed'))}>修改标题</button>
          <MarkdownEditor value={value} onChange={setValue} />
          <output>{value}</output>
        </>
      );
    }
    await act(() => root.render(<Controlled />));
    await act(() => {
      doc().focus();
      paste('普通文字与 **加粗**');
    });
    await act(() => button('修改标题').click());
    await act(() => button('撤销').click());
    expect(doc().textContent).toBe('普通文字与 **加粗**');
    expect(document.querySelector('output')!.textContent).toContain(prefix.replace('title: keep', 'title: changed'));
    await act(() => button('重做').click());
    expect(doc().querySelector('strong')?.textContent).toBe('加粗');
    expect(document.querySelector('output')!.textContent).toContain('title: changed');
  });

  it('creates numbered lists and quotes with inline content through controlled updates', async () => {
    function Controlled() {
      const [value, setValue] = useState('');
      return (
        <>
          <MarkdownEditor value={value} onChange={setValue} />
          <output>{value}</output>
        </>
      );
    }
    await act(() => root.render(<Controlled />));
    await act(() => {
      doc().focus();
      paste('3. **第一项** 与 `代码`');
      key('Enter');
    });
    expect(doc().querySelector('ol')?.getAttribute('start')).toBe('3');
    expect(doc().querySelector('ol strong')?.textContent).toBe('第一项');
    expect(doc().querySelector('ol code')?.textContent).toBe('代码');
    await act(() => {
      key('Enter');
      paste('第二项');
    });
    expect(doc().querySelectorAll('ol > li')).toHaveLength(2);
    expect(document.querySelector('output')!.textContent).toContain('4. 第二项');
    await act(() => {
      key('Enter');
      key('Enter');
      paste('> 引用与 *斜体*');
      key('Enter');
    });
    expect(doc().querySelector('blockquote em')?.textContent).toBe('斜体');
    expect(document.querySelector('output')!.textContent).toContain('> 引用与');
    expect(doc().querySelectorAll('ol > li')).toHaveLength(2);
  });

  it('menu closes on source switch, disable and unmount without a mode-change write', async () => {
    const change = vi.fn();
    function Controlled({ disabled = false }: { disabled?: boolean }) {
      const [value, setValue] = useState('');
      return (
        <MarkdownEditor
          value={value}
          onChange={(next) => {
            change(next);
            setValue(next);
          }}
          disabled={disabled}
        />
      );
    }
    await act(() => root.render(<Controlled />));
    await act(() => {
      doc().focus();
      paste('/');
    });
    expect(menu()).not.toBeNull();
    change.mockClear();
    await act(() => button('源码').click());
    expect(menu()).toBeNull();
    expect(change).not.toHaveBeenCalled();
    await act(() => button('所见即所得').click());
    await act(() => doc().focus());
    expect(menu()).not.toBeNull();
    await act(() => root.render(<Controlled disabled />));
    expect(menu()).toBeNull();
    await act(() => root.render(<p>closed</p>));
    expect(menu()).toBeNull();
    expect(change).not.toHaveBeenCalled();
  });
});
