// @vitest-environment jsdom
import { act } from 'react';
import type { ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ThumbnailPreview } from './ThumbnailPreview';

let root: ReturnType<typeof createRoot>;
const view = vi.fn();
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  document.body.innerHTML = '<div id="root"></div><button id="outside">外部</button>';
  root = createRoot(document.getElementById('root')!);
  vi.clearAllMocks();
});
afterEach(async () => {
  await act(() => root.unmount());
  vi.restoreAllMocks();
});
async function render(element: ReactNode = preview()) {
  await act(() => root.render(element));
}
function preview(disabled = false) {
  return (
    <ThumbnailPreview src="/uploads/static-poster.webp" alt="湖边" disabled={disabled}>
      <button onClick={view}>查看完整媒体</button>
    </ThumbnailPreview>
  );
}
function trigger() {
  return document.querySelector<HTMLButtonElement>('#root button')!;
}
function popup() {
  return document.querySelector<HTMLElement>('[data-thumbnail-preview]');
}
function pointer(type: string, pointerType = 'mouse', relatedTarget: EventTarget | null = null) {
  const event = new MouseEvent(type, { bubbles: true, relatedTarget });
  Object.defineProperty(event, 'pointerType', { value: pointerType });
  return event;
}
async function hover() {
  await act(() => trigger().dispatchEvent(pointer('pointerover')));
}

describe('静态缩略图预览', () => {
  it('悬停显示独立静态图片 portal，不受列表裁切，也不播放视频或触发查看', async () => {
    await render(<div style={{ overflow: 'hidden' }}>{preview()}</div>);
    await hover();
    expect(popup()?.parentElement).toBe(document.body);
    expect(popup()?.querySelector('img')?.getAttribute('src')).toBe('/uploads/static-poster.webp');
    expect(popup()?.getAttribute('aria-hidden')).toBe('true');
    expect(document.querySelector('video')).toBeNull();
    expect(view).not.toHaveBeenCalled();
    await act(() => trigger().dispatchEvent(pointer('pointerout', 'mouse', document.body)));
    expect(popup()).toBeNull();
  });

  it('键盘聚焦保持原控件焦点，Escape 收起，点击保留原完整查看操作', async () => {
    await render();
    await act(() => trigger().focus());
    expect(popup()).not.toBeNull();
    expect(document.activeElement).toBe(trigger());
    await act(() => trigger().dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
    expect(popup()).toBeNull();
    await act(() => {
      trigger().blur();
      trigger().focus();
    });
    expect(popup()).not.toBeNull();
    await act(() => trigger().click());
    expect(popup()).toBeNull();
    expect(view).toHaveBeenCalledOnce();
    expect(document.activeElement).toBe(trigger());
  });

  it('预览在当前 dialog 内，聚焦缩略图不产生额外可聚焦控件', async () => {
    await render(<div role="dialog">{preview()}</div>);
    await act(() => trigger().focus());
    const dialog = document.querySelector('[role="dialog"]')!;
    expect(popup()?.parentElement).toBe(dialog);
    expect(dialog.querySelectorAll('button,a,input,[tabindex]')).toHaveLength(1);
    expect(document.activeElement).toBe(trigger());
    await act(() => document.querySelector<HTMLButtonElement>('#outside')!.focus());
    expect(popup()).toBeNull();
  });

  it('屏幕边缘的预览保持在视口内，滚动或锚点离开视口后收起', async () => {
    await render();
    const anchor = trigger().parentElement!;
    const bounds = {
      x: window.innerWidth - 80,
      y: window.innerHeight - 56,
      left: window.innerWidth - 80,
      right: window.innerWidth,
      top: window.innerHeight - 56,
      bottom: window.innerHeight,
      width: 80,
      height: 56,
      toJSON() {},
    };
    const measure = vi.spyOn(anchor, 'getBoundingClientRect').mockReturnValue(bounds);
    await hover();
    const style = popup()!.style;
    expect(parseFloat(style.left)).toBeGreaterThanOrEqual(8);
    expect(parseFloat(style.left) + parseFloat(style.width)).toBeLessThanOrEqual(window.innerWidth - 8);
    expect(parseFloat(style.top)).toBeGreaterThanOrEqual(8);
    expect(parseFloat(style.top) + parseFloat(style.height)).toBeLessThanOrEqual(window.innerHeight - 8);
    await act(() => document.dispatchEvent(new Event('scroll')));
    expect(popup()).toBeNull();
    await hover();
    expect(popup()).not.toBeNull();
    measure.mockReturnValue({ ...bounds, left: window.innerWidth + 1, right: window.innerWidth + 81 });
    await act(() => window.dispatchEvent(new Event('resize')));
    expect(popup()).toBeNull();
  });

  it('触摸点按不弹预览，仍可打开完整媒体', async () => {
    await render();
    await act(() => {
      trigger().dispatchEvent(pointer('pointerover', 'touch'));
      trigger().dispatchEvent(pointer('pointerdown', 'touch'));
      trigger().focus();
    });
    expect(popup()).toBeNull();
    await act(() => trigger().click());
    expect(view).toHaveBeenCalledOnce();
    expect(popup()).toBeNull();
  });

  it('处理期间关闭现有预览，并禁止悬停再次展开', async () => {
    await render();
    await hover();
    expect(popup()).not.toBeNull();
    await render(preview(true));
    expect(popup()).toBeNull();
    await hover();
    expect(popup()).toBeNull();
  });
});
