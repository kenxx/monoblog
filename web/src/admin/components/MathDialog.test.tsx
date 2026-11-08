// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MathDialog } from './MathDialog';
import { Dialog } from './Dialog';

vi.mock('mathlive', () => {
  class MathfieldElement extends HTMLElement {
    static fontsDirectory: string | null = '';
    static soundsDirectory: string | null = '';
    static locale = '';
    value = '';
    mathVirtualKeyboardPolicy = '';
  }
  customElements.define('math-field', MathfieldElement);
  return { MathfieldElement };
});
let root: ReturnType<typeof createRoot>;
const submit = vi.fn(),
  close = vi.fn(),
  hide = vi.fn(),
  show = vi.fn();
let keyboard: EventTarget & { visible: boolean; boundingRect: { height: number } };
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  document.body.innerHTML = '<button id="trigger">公式</button><div id="root"></div>';
  root = createRoot(document.getElementById('root')!);
  vi.clearAllMocks();
  keyboard = Object.assign(new EventTarget(), { visible: false, boundingRect: { height: 0 }, hide, show });
  Object.assign(window, { mathVirtualKeyboard: keyboard });
});
afterEach(async () => {
  await act(() => root.unmount());
});
async function render(latex = 'x^2') {
  await act(() => root.render(<MathDialog request={{ latex, display: false, onSubmit: submit }} onClose={close} />));
}
function button(name: string) {
  return [...document.querySelectorAll('button')].find((item) => item.textContent?.trim() === name)!;
}

describe('数学公式输入', () => {
  it('可视化与 LaTeX 双向同步，独立公式提交保留源码', async () => {
    await render('\\frac{1}{2}');
    const math = document.querySelector('math-field')! as HTMLElement & { value: string };
    expect(math.value).toBe('\\frac{1}{2}');
    await act(() => {
      math.value = 'x+1';
      math.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const source = document.querySelector('textarea')!;
    expect(source.value).toBe('x+1');
    await act(() => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(source, '\\sqrt{x}');
      source.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(() => document.querySelector<HTMLButtonElement>('[role="combobox"]')!.click());
    const display = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find(
      (option) => option.textContent === '独立公式',
    )!;
    await act(() => display.click());
    expect(math.value).toBe('\\sqrt{x}');
    await act(() => button('插入公式').click());
    expect(submit).toHaveBeenCalledWith('\\sqrt{x}', true);
    expect(close).toHaveBeenCalledOnce();
  });

  it('空公式不能插入，取消不修改正文', async () => {
    await render('');
    expect(button('插入公式').disabled).toBe(true);
    await act(() => button('取消').click());
    expect(submit).not.toHaveBeenCalled();
    expect(close).toHaveBeenCalledOnce();
  });

  it('符号键盘改变弹窗可用高度，退出时关闭键盘', async () => {
    await render();
    await act(() => button('符号键盘').click());
    expect(show).toHaveBeenCalledOnce();
    await act(() => {
      keyboard.visible = true;
      keyboard.boundingRect.height = 250;
      keyboard.dispatchEvent(new Event('geometrychange'));
    });
    expect(document.querySelector<HTMLElement>('[role="dialog"]')!.style.maxHeight).toContain('250px');
    await act(() => root.render(null));
    expect(hide).toHaveBeenCalledOnce();
  });
});

describe('统一弹窗焦点', () => {
  it('支持 Tab 圈选、Escape、关闭后恢复触发器和滚动', async () => {
    const trigger = document.getElementById('trigger')!;
    trigger.focus();
    document.body.style.overflow = 'auto';
    await act(() =>
      root.render(
        <Dialog title="测试弹窗" onClose={close}>
          <button id="last">末尾</button>
        </Dialog>,
      ),
    );
    const panel = document.querySelector<HTMLElement>('[role="dialog"]')!;
    expect(document.activeElement).toBe(panel);
    await act(() =>
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true })),
    );
    expect(document.activeElement?.getAttribute('aria-label')).toBe('关闭弹窗');
    document.getElementById('last')!.focus();
    await act(() =>
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true })),
    );
    expect(document.activeElement?.getAttribute('aria-label')).toBe('关闭弹窗');
    await act(() =>
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })),
    );
    expect(close).toHaveBeenCalledOnce();
    await act(() => root.render(null));
    expect(document.activeElement).toBe(trigger);
    expect(document.body.style.overflow).toBe('auto');
  });

  it('提交已经恢复编辑器光标时不抢回触发器', async () => {
    document.getElementById('trigger')!.focus();
    await act(() =>
      root.render(
        <Dialog title="测试" onClose={close}>
          内容
        </Dialog>,
      ),
    );
    const editor = document.createElement('div');
    editor.tabIndex = 0;
    document.body.append(editor);
    editor.focus();
    await act(() => root.render(null));
    expect(document.activeElement).toBe(editor);
  });
});
