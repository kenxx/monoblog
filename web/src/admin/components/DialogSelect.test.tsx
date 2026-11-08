// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Dialog } from './Dialog';
import { Field, Input, Select } from './ui';

let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById('root')!);
});
afterEach(async () => {
  await act(() => root.unmount());
});

async function render(onClose = vi.fn()) {
  await act(() =>
    root.render(
      <Dialog title="编辑设置" onClose={onClose}>
        <Input aria-label="说明" />
        <Field label="位置">
          <Select defaultValue="inline" onKeyDown={() => {}}>
            <option value="inline">行内</option>
            <option value="block">独立</option>
          </Select>
        </Field>
      </Dialog>,
    ),
  );
  return { onClose, trigger: document.querySelector<HTMLButtonElement>('[role="combobox"]')! };
}
async function key(trigger: HTMLElement, key: string) {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
  await act(() => trigger.dispatchEvent(event));
  return event;
}

describe('弹窗内的自定义 Select', () => {
  it('列表在弹窗内，Escape 先取消选择，再关闭弹窗', async () => {
    const { trigger, onClose } = await render();
    await act(() => {
      trigger.focus();
      trigger.click();
    });
    const dialog = document.querySelector('[role="dialog"]')!;
    expect(dialog.contains(document.querySelector('[role="listbox"]'))).toBe(true);
    await key(trigger, 'ArrowDown');
    await key(trigger, 'Escape');
    expect(document.querySelector('[role="listbox"]')).toBeNull();
    expect(trigger.textContent).toContain('行内');
    expect(document.activeElement).toBe(trigger);
    expect(onClose).not.toHaveBeenCalled();
    await key(trigger, 'Escape');
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('最后控件上的 Tab 确认选项，并遵循外层焦点圈', async () => {
    const { trigger, onClose } = await render();
    await act(() => {
      trigger.focus();
      trigger.click();
    });
    await key(trigger, 'ArrowDown');
    const event = await key(trigger, 'Tab');
    expect(document.querySelector('[role="listbox"]')).toBeNull();
    expect(trigger.textContent).toContain('独立');
    expect(event.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(document.querySelector('[aria-label="关闭弹窗"]'));
    expect(onClose).not.toHaveBeenCalled();
  });
});
