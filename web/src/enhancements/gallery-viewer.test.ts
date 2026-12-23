// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { enhanceGallery } from './gallery-viewer';

function mount() {
  document.body.innerHTML = `<main>
    <a href="/albums/a/1/" data-gallery-photo data-title="海边" data-full="/one.jpg" data-kind="image">海边</a>
    <a href="/albums/a/2/" data-gallery-photo data-title="波浪" data-full="/two.jpg" data-video="/clip.mp4" data-kind="live_photo">波浪</a>
    <dialog data-gallery-viewer>
      <h2 data-gallery-title></h2><span data-gallery-count></span><time data-gallery-date></time>
      <div data-gallery-media></div><a data-gallery-detail></a>
      <button data-gallery-close></button><button data-gallery-zoom></button>
      <button data-gallery-prev></button><button data-gallery-next></button>
    </dialog></main>`;
  const root = document.querySelector('main')!;
  const dialog = root.querySelector('dialog')!;
  dialog.showModal = vi.fn(() => {
    dialog.open = true;
  });
  dialog.close = vi.fn(() => {
    dialog.open = false;
    dialog.dispatchEvent(new Event('close'));
  });
  const first = root.querySelector<HTMLAnchorElement>('a')!;
  const get = <T extends HTMLElement>(suffix: string) => root.querySelector<T>(`[data-gallery-${suffix}]`)!;
  enhanceGallery(root);
  return { root, dialog, first, get };
}

afterEach(() => {
  document.body.replaceChildren();
});
describe('公开相册看图模式', () => {
  it('可放大、用方向键翻到实况、关闭后恢复焦点，不自动播放', () => {
    const { root, dialog, first, get } = mount();
    first.click();
    expect(dialog.open).toBe(true);
    expect(get('count').textContent).toBe('01 / 02');
    expect(get('prev').matches(':disabled')).toBe(true);
    expect(get('media').querySelector('img')?.getAttribute('src')).toBe('/one.jpg');
    get('zoom').click();
    expect(get('media').hasAttribute('data-zoomed')).toBe(true);
    get('zoom').click();
    dialog.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    expect(get('count').textContent).toBe('02 / 02');
    const video = get('media').querySelector('video')!;
    expect(video.autoplay).toBe(false);
    expect(video.muted && video.loop && video.controls).toBe(true);
    expect(video.getAttribute('src')).toBe('/clip.mp4');
    expect(get('next').matches(':disabled')).toBe(true);
    expect(get('detail').getAttribute('href')).toBe('/albums/a/2/');
    get('close').click();
    expect(root.querySelector('video')).toBeNull();
    expect(document.activeElement).toBe(first);
    expect(dialog.open).toBe(false);
  });

  it('带修饰键的点击不拦截正常文章式链接', () => {
    const { dialog, first } = mount();
    document.addEventListener('click', (event) => event.preventDefault(), { once: true });
    first.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, metaKey: true }));
    expect(dialog.showModal).not.toHaveBeenCalled();
  });
});
