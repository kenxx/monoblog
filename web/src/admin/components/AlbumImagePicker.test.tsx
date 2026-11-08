// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AlbumImagePicker } from './AlbumImagePicker';

const mocks = vi.hoisted(() => ({ listAlbums: vi.fn(), listPhotos: vi.fn() }));
vi.mock('../api/client', () => ({ adminApi: mocks }));
let root: ReturnType<typeof createRoot>;
const select = vi.fn(),
  close = vi.fn();
const photo = { id: 1, url: '/uploads/one.png', thumb_url: '/uploads/one-small.png', caption: '山景' };
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById('root')!);
  vi.clearAllMocks();
  mocks.listAlbums.mockResolvedValue({
    albums: [
      { id: 1, name: '旅行' },
      { id: 2, name: '随拍' },
    ],
  });
  mocks.listPhotos.mockResolvedValue({ photos: [photo] });
});
afterEach(async () => {
  await act(() => root.unmount());
});
async function render() {
  await act(() => root.render(<AlbumImagePicker onSelect={select} onClose={close} />));
}
async function change(name: string) {
  await act(() => document.querySelector<HTMLButtonElement>('[role="combobox"]')!.click());
  const option = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find(
    (item) => item.textContent === name,
  )!;
  await act(() => option.click());
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

describe('相册封面选择', () => {
  it('相册列表已返回但照片仍等待时保留加载状态，不提前显示空相册', async () => {
    const pending = deferred<{ photos: (typeof photo)[] }>();
    mocks.listPhotos.mockReturnValueOnce(pending.promise);
    await render();
    expect(document.querySelector('[role="combobox"]')?.textContent).toContain('旅行');
    expect(mocks.listPhotos).toHaveBeenCalledExactlyOnceWith(1);
    expect(document.querySelector('[role="status"]')?.textContent).toBe('正在加载图片…');
    expect(document.body.textContent).not.toContain('暂无图片');
    expect(document.querySelector('img')).toBeNull();
    await act(() => pending.resolve({ photos: [photo] }));
    expect(document.querySelector('[role="status"]')).toBeNull();
    expect(document.querySelector('img')!.getAttribute('src')).toBe(photo.thumb_url);
    expect(document.body.textContent).not.toContain('暂无图片');
    expect(select).not.toHaveBeenCalled();
  });

  it('显示静态缩略图，选择时保留静态大图的画质并关闭弹窗', async () => {
    await render();
    expect(mocks.listPhotos).toHaveBeenCalledWith(1);
    expect(document.querySelector('img')!.getAttribute('src')).toBe(photo.thumb_url);
    await act(() => document.querySelector<HTMLButtonElement>('[aria-label="选用封面：山景"]')!.click());
    expect(select).toHaveBeenCalledWith(photo.url);
    expect(close).toHaveBeenCalledOnce();
  });

  it.each(['video', 'live_photo'])('%s 使用静态大图设为封面，不选择播放源或原件', async (media_type) => {
    mocks.listPhotos.mockResolvedValue({
      photos: [
        {
          ...photo,
          media_type,
          video_url: '/uploads/play.mp4',
          original_url: '/uploads/original.mov',
          duration_ms: 3000,
        },
      ],
    });
    await render();
    expect(document.querySelector('video')).toBeNull();
    expect(document.body.textContent).toContain(media_type === 'video' ? '视频 · 0:03' : 'LIVE · 0:03');
    await act(() => document.querySelector<HTMLButtonElement>('[aria-label="选用封面：山景"]')!.click());
    expect(select).toHaveBeenCalledExactlyOnceWith(photo.url);
  });

  it('快速切换相册时忽略迟到的旧图片列表', async () => {
    const old = deferred<{ photos: (typeof photo)[] }>();
    mocks.listPhotos
      .mockReturnValueOnce(old.promise)
      .mockResolvedValueOnce({ photos: [{ ...photo, id: 2, caption: '新图' }] });
    await render();
    await change('随拍');
    expect(document.body.textContent).toContain('新图');
    await act(() => old.resolve({ photos: [photo] }));
    expect(document.body.textContent).not.toContain('山景');
  });

  it('相册列表失败可重试，空列表显示可操作提示', async () => {
    mocks.listAlbums.mockRejectedValueOnce(new Error('网络断开')).mockResolvedValueOnce({ albums: [] });
    await render();
    expect(document.body.textContent).toContain('网络断开');
    const retry = [...document.querySelectorAll('button')].find((item) => item.textContent === '重试加载')!;
    await act(() => retry.click());
    expect(document.body.textContent).toContain('暂无图片');
    expect(select).not.toHaveBeenCalled();
  });

  it('重试重新校验相册，删除的旧相册不再请求', async () => {
    mocks.listPhotos.mockRejectedValueOnce(new Error('相册已删除'));
    await render();
    mocks.listAlbums.mockResolvedValueOnce({ albums: [{ id: 2, name: '随拍' }] });
    mocks.listPhotos.mockResolvedValueOnce({ photos: [{ ...photo, caption: '新封面' }] });
    await act(() => [...document.querySelectorAll('button')].find((item) => item.textContent === '重试加载')!.click());
    expect(mocks.listPhotos.mock.calls.map(([id]) => id)).toEqual([1, 2]);
    expect(document.querySelector('[role="combobox"]')?.textContent).toContain('随拍');
    expect(document.body.textContent).toContain('新封面');
  });

  it('重试期间等待新相册列表，原相册仍存在时保留选择并重新加载照片', async () => {
    await render();
    mocks.listPhotos.mockRejectedValueOnce(new Error('暂时断开'));
    await change('随拍');
    const pending = deferred<{ albums: { id: number; name: string }[] }>();
    mocks.listAlbums.mockReturnValueOnce(pending.promise);
    const attempts = mocks.listPhotos.mock.calls.length;
    await act(() => [...document.querySelectorAll('button')].find((item) => item.textContent === '重试加载')!.click());
    expect(mocks.listPhotos).toHaveBeenCalledTimes(attempts);
    expect(document.querySelector('[role="status"]')).not.toBeNull();
    await act(() =>
      pending.resolve({
        albums: [
          { id: 1, name: '旅行' },
          { id: 2, name: '随拍' },
        ],
      }),
    );
    expect(mocks.listPhotos).toHaveBeenLastCalledWith(2);
    expect(mocks.listPhotos).toHaveBeenCalledTimes(attempts + 1);
    expect(document.querySelector('[role="combobox"]')?.textContent).toContain('随拍');
  });

  it('重试返回空相册列表时清空旧选择和照片，不请求已删除的相册', async () => {
    mocks.listPhotos.mockRejectedValueOnce(new Error('相册已删除'));
    await render();
    mocks.listAlbums.mockResolvedValueOnce({ albums: [] });
    await act(() => [...document.querySelectorAll('button')].find((item) => item.textContent === '重试加载')!.click());
    expect(mocks.listPhotos).toHaveBeenCalledExactlyOnceWith(1);
    expect(document.querySelector('[role="combobox"]')?.textContent).toContain('选择相册');
    expect(document.querySelector('img')).toBeNull();
    expect(document.body.textContent).toContain('暂无图片');
  });

  it('GIF 使用静态帧；静态帧缺失的动画或视频显示占位并禁止选择', async () => {
    mocks.listPhotos.mockResolvedValue({
      photos: [
        { ...photo, url: '/uploads/animated.gif?version=2' },
        { ...photo, id: 2, caption: '旧动画', url: '/uploads/old.gif', thumb_url: '' },
        { ...photo, id: 3, caption: '旧视频', media_type: 'video', url: '/uploads/old.mov', thumb_url: null },
      ],
    });
    await render();
    const images = [...document.querySelectorAll('img')];
    expect(images[0].getAttribute('src')).toBe(photo.thumb_url);
    expect(images.slice(1).every((image) => image.getAttribute('src')?.startsWith('data:image/svg+xml,'))).toBe(true);
    await act(() => document.querySelector<HTMLButtonElement>('[aria-label="选用封面：山景"]')!.click());
    expect(select).toHaveBeenCalledExactlyOnceWith(photo.thumb_url);
    const unavailable = document.querySelector<HTMLButtonElement>('[aria-label="选用封面：旧动画"]')!;
    expect(unavailable.disabled).toBe(true);
    await act(() => unavailable.click());
    expect(select).toHaveBeenCalledOnce();
  });
});
