// @vitest-environment jsdom
import { act, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Dialog } from './Dialog';
import { Btn, Input, Select } from './ui';

let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  document.body.innerHTML = '<div id="root"></div>';
  document.body.style.overflow = 'auto';
  root = createRoot(document.getElementById('root')!);
});
afterEach(async () => {
  await act(() => root.unmount());
});

function Example() {
  const [open, setOpen] = useState(false);
  const [album, setAlbum] = useState(false);
  return (
    <>
      <Btn aria-label="打开设置" onClick={() => setOpen(true)}>
        设置
      </Btn>
      <Dialog title="文章设置" open={open} placement="right" onClose={() => setOpen(false)}>
        <Input aria-label="名称" defaultValue="草稿" />
        <Btn onClick={() => setAlbum(true)}>选择相册</Btn>
        <Select aria-label="分类">
          <option value="a">杂记</option>
          <option value="b">技术</option>
        </Select>
      </Dialog>
      {album && (
        <Dialog title="相册" onClose={() => setAlbum(false)}>
          <Input aria-label="搜索相册" />
        </Dialog>
      )}
    </>
  );
}
function trigger() {
  return document.querySelector<HTMLButtonElement>('[aria-label="打开设置"]')!;
}
function drawer() {
  return document.querySelector<HTMLElement>('[role="dialog"]')!;
}
async function open() {
  await act(() => {
    trigger().focus();
    trigger().click();
  });
}
async function key(target: HTMLElement, value: string, shiftKey = false) {
  const event = new KeyboardEvent('keydown', { key: value, shiftKey, bubbles: true, cancelable: true });
  await act(() => target.dispatchEvent(event));
  return event;
}

describe('持久挂载的设置抽屉', () => {
  it('关闭时不锁页面或占用焦点，打开后圈定焦点，Escape返回触发按钮', async () => {
    await act(() => root.render(<Example />));
    expect(drawer().closest('[hidden]')).not.toBeNull();
    expect(drawer().closest('[inert]')).not.toBeNull();
    expect(document.body.style.overflow).toBe('auto');
    await open();
    expect(document.activeElement).toBe(drawer());
    expect(document.body.style.overflow).toBe('hidden');
    const select = drawer().querySelector<HTMLButtonElement>('[role="combobox"]')!;
    await act(() => select.focus());
    expect((await key(select, 'Tab')).defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(drawer().querySelector('[aria-label="关闭弹窗"]'));
    await key(document.activeElement as HTMLElement, 'Escape');
    expect(drawer().closest('[hidden]')).not.toBeNull();
    expect(document.body.style.overflow).toBe('auto');
    expect(document.activeElement).toBe(trigger());
  });

  it('收起后保留输入及组件DOM，重新打开不会重置状态', async () => {
    await act(() => root.render(<Example />));
    await open();
    const name = drawer().querySelector<HTMLInputElement>('[aria-label="名称"]')!;
    name.value = '尚未保存的新标题';
    await key(name, 'Escape');
    await open();
    expect(drawer().querySelector('[aria-label="名称"]')).toBe(name);
    expect(name.value).toBe('尚未保存的新标题');
  });

  it('嵌套相册弹窗仅消费自己的Escape，关闭后仍锁定抽屉并返回内部触发器', async () => {
    await act(() => root.render(<Example />));
    await open();
    const album = [...drawer().querySelectorAll<HTMLButtonElement>('button')].find(
      (button) => button.textContent === '选择相册',
    )!;
    await act(() => {
      album.focus();
      album.click();
    });
    expect(document.querySelectorAll('[role="dialog"]')).toHaveLength(2);
    await key(document.querySelector<HTMLElement>('[aria-label="搜索相册"]')!, 'Escape');
    expect(document.querySelectorAll('[role="dialog"]')).toHaveLength(1);
    expect(drawer().closest('[hidden]')).toBeNull();
    expect(document.body.style.overflow).toBe('hidden');
    expect(document.activeElement).toBe(album);
    await key(album, 'Escape');
    expect(drawer().closest('[hidden]')).not.toBeNull();
    expect(document.body.style.overflow).toBe('auto');
  });
});
