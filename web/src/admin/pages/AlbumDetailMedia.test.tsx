// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PhotoDto } from '../api/client';
import type { AlbumMediaResult } from '../lib/album-media';
import { AlbumDetailPage } from './AlbumDetail';

const mocks = vi.hoisted(() => ({
  listAlbums: vi.fn(),
  listPhotos: vi.fn(),
  addPhoto: vi.fn(),
  updatePhoto: vi.fn(),
  upload: vi.fn(),
}));
vi.mock('../api/client', async (original) => ({
  ...(await original<typeof import('../api/client')>()),
  adminApi: mocks,
}));
vi.mock('../lib/album-media', async (original) => ({
  ...(await original<typeof import('../lib/album-media')>()),
  uploadAlbumMedia: mocks.upload,
}));
let root: ReturnType<typeof createRoot>;
let photos: PhotoDto[];
const photo = (id: number, kind: 'image' | 'video' | 'live_photo' = 'image') =>
  ({
    id,
    album_id: 1,
    s3_key: `orig-${id}`,
    url: `/uploads/${id}.webp`,
    thumb_url: `/uploads/${id}-thumb.webp`,
    caption: `影像 ${id}`,
    taken_at: null,
    sort_order: id,
    created_at: '',
    media_type: kind,
    original_url: `/uploads/${id}.${kind === 'video' ? 'mov' : 'heic'}`,
    video_url: kind === 'image' ? '' : `/uploads/${id}.mp4`,
    motion_original_url: kind === 'live_photo' ? `/uploads/${id}-motion.mov` : '',
    duration_ms: kind === 'image' ? null : 3000,
  }) satisfies PhotoDto;
const result = (kind: 'image' | 'video' | 'live_photo'): AlbumMediaResult => ({
  original: { key: 'original', url: '/uploads/original' },
  large: { key: 'poster', url: '/uploads/poster.webp' },
  thumb: { key: 'thumb', url: '/uploads/thumb.webp' },
  mediaType: kind,
  ...(kind !== 'image' ? { video: { key: 'play', url: '/uploads/play.mp4' }, durationMs: 3200 } : {}),
  ...(kind === 'live_photo' ? { motionOriginal: { key: 'motion', url: '/uploads/motion.mov' } } : {}),
});
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById('root')!);
  vi.clearAllMocks();
  photos = [];
  mocks.listAlbums.mockResolvedValue({ albums: [{ id: 1, name: '旅行', slug: 'trip', description: '' }] });
  mocks.listPhotos.mockImplementation(async () => ({ photos: [...photos] }));
  mocks.addPhoto.mockImplementation(async (_id, input) => {
    const p = { ...photo(photos.length + 1), ...input };
    photos.push(p);
    return p;
  });
  mocks.updatePhoto.mockImplementation(async (id, input) => {
    const current = photos.find((item) => item.id === id)!;
    Object.assign(current, input);
    return current;
  });
});
afterEach(async () => {
  await act(() => root.unmount());
  vi.restoreAllMocks();
});
async function render() {
  const router = createMemoryRouter([{ path: '/:id', element: <AlbumDetailPage /> }], { initialEntries: ['/1'] });
  await act(() => root.render(<RouterProvider router={router} />));
}
async function files(list: File[]) {
  const input = document.querySelector<HTMLInputElement>('input[type="file"]')!;
  Object.defineProperty(input, 'files', { configurable: true, value: list });
  await act(() => input.dispatchEvent(new Event('change', { bubbles: true })));
}
async function click(label: string) {
  const button = [...document.querySelectorAll<HTMLButtonElement>('button')].find(
    (b) => !b.closest('[hidden]') && (b.textContent === label || b.getAttribute('aria-label') === label),
  )!;
  await act(() => button.click());
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
}
async function fill(label: string, value: string) {
  const control =
    document.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`) ??
    ([...document.querySelectorAll('label')].find((item) => item.textContent === label)?.control as HTMLInputElement);
  await act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(control, value);
    control.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

describe('相册媒体导入与大图', () => {
  it('同名HEIC与MOV组成一条实况，孤立MOV作为视频，并登记独立原件与播放源', async () => {
    mocks.upload.mockResolvedValueOnce(result('live_photo')).mockResolvedValueOnce(result('video'));
    await render();
    await files([
      new File(['image'], 'IMG_1.HEIC'),
      new File(['motion'], 'IMG_1.MOV'),
      new File(['video'], 'trip.MOV'),
    ]);
    expect(mocks.upload).toHaveBeenCalledTimes(2);
    expect(mocks.upload.mock.calls[0][1]).toEqual(
      expect.objectContaining({ kind: 'live_photo', name: 'IMG_1.HEIC + IMG_1.MOV' }),
    );
    expect(mocks.upload.mock.calls[1][1]).toEqual(expect.objectContaining({ kind: 'video', name: 'trip.MOV' }));
    expect(mocks.addPhoto.mock.calls[0]).toEqual([
      1,
      expect.objectContaining({
        media_type: 'live_photo',
        url: '/uploads/poster.webp',
        thumb_url: '/uploads/thumb.webp',
        original_url: '/uploads/original',
        video_url: '/uploads/play.mp4',
        motion_original_url: '/uploads/motion.mov',
        duration_ms: 3200,
      }),
    ]);
    expect(mocks.addPhoto.mock.calls[1][1]).toEqual(
      expect.objectContaining({ media_type: 'video', motion_original_url: '' }),
    );
    expect(document.querySelectorAll('img')).toHaveLength(2);
    expect(document.querySelector('video')).toBeNull();
    expect(document.body.textContent).toContain('实况照片 0:03');
  });

  it('全批校验明确拒绝不支持文件，不静默过滤也不先上传其它有效文件', async () => {
    await render();
    await files([new File(['image'], 'valid.jpg'), new File(['text'], 'notes.txt')]);
    expect(document.body.textContent).toContain('「notes.txt」格式不支持');
    expect(mocks.upload).not.toHaveBeenCalled();
    expect(mocks.addPhoto).not.toHaveBeenCalled();
  });

  it('上传等待时防重复，后续失败仍展示已登记媒体并明确失败文件', async () => {
    const pending = deferred<AlbumMediaResult>();
    mocks.upload.mockReturnValueOnce(pending.promise).mockRejectedValueOnce(new Error('转换失败'));
    await render();
    const selection = [new File(['video'], 'first.mp4'), new File(['video'], 'second.mp4')];
    await files(selection);
    await files(selection);
    expect(mocks.upload).toHaveBeenCalledTimes(1);
    expect([...document.querySelectorAll('button')].find((b) => b.textContent === '上传照片或视频')!.disabled).toBe(
      true,
    );
    await act(() => pending.resolve(result('video')));
    expect(mocks.addPhoto).toHaveBeenCalledTimes(1);
    expect(document.querySelector('img')).not.toBeNull();
    expect(document.body.textContent).toContain('「second.mp4」转换失败');
  });

  it('视频列表静止，点击弹窗才显示带controls的播放器，不自动播放', async () => {
    photos = [photo(1, 'video')];
    const play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue();
    await render();
    expect(document.querySelector('video')).toBeNull();
    await click('查看视频：影像 1');
    const video = document.querySelector('video')!;
    expect(video.getAttribute('src')).toBe('/uploads/1.mp4');
    expect(video.poster).toContain('/uploads/1.webp');
    expect(video.controls).toBe(true);
    expect(video.autoplay).toBe(false);
    expect(video.playsInline).toBe(true);
    expect(video.preload).toBe('metadata');
    expect(play).not.toHaveBeenCalled();
    expect(document.querySelector<HTMLAnchorElement>('a[download]')!.getAttribute('href')).toBe('/uploads/1.mov');
    await click('关闭弹窗');
    expect(document.querySelector('video')).toBeNull();
  });

  it('实况照片打开后静止，明确点击播放实况才调用播放，原图和MOV均可下载', async () => {
    photos = [photo(1, 'live_photo')];
    const play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue();
    await render();
    await click('查看实况照片：影像 1');
    const video = document.querySelector('video')!;
    expect(video.muted).toBe(true);
    expect(video.loop).toBe(true);
    expect(video.autoplay).toBe(false);
    expect(play).not.toHaveBeenCalled();
    await click('播放实况');
    expect(play).toHaveBeenCalledOnce();
    expect(document.body.textContent).toContain('暂停实况');
    expect([...document.querySelectorAll<HTMLAnchorElement>('a[download]')].map((a) => a.getAttribute('href'))).toEqual(
      ['/uploads/1.heic', '/uploads/1-motion.mov'],
    );
  });

  it('从列表编辑说明和拍摄时间，清除拍摄时间后显示创建时间', async () => {
    photos = [{ ...photo(1), taken_at: '2026-10-01T08:00:00Z', created_at: '2026-10-04T08:00:00Z' }];
    await render();
    await click('编辑');
    await fill('照片说明', '  湖边散步  ');
    await fill('拍摄时间', '');
    await click('保存');
    expect(mocks.updatePhoto).toHaveBeenCalledExactlyOnceWith(1, { caption: '湖边散步', taken_at: null });
    expect(document.querySelector('ul[aria-label="相册照片列表"]')!.textContent).toContain('创建时间');
    expect(document.querySelector('ul[aria-label="相册照片列表"]')!.textContent).toContain('湖边散步');
    expect([...document.querySelectorAll('[role="dialog"]')].filter((item) => !item.closest('[hidden]'))).toHaveLength(
      0,
    );
  });

  it('照片保存失败保留输入，等待时防重复和关闭，再次保存可以重试', async () => {
    photos = [photo(1)];
    const pending = deferred<PhotoDto>();
    mocks.updatePhoto.mockReturnValueOnce(pending.promise);
    await render();
    await click('编辑');
    await fill('照片说明', '新的说明');
    await fill('拍摄时间', '2026-09-20T10:30');
    await click('保存');
    await click('保存');
    await click('关闭弹窗');
    expect(mocks.updatePhoto).toHaveBeenCalledTimes(1);
    expect([...document.querySelectorAll('[role="dialog"]')].filter((item) => !item.closest('[hidden]'))).toHaveLength(
      1,
    );
    await act(() => pending.reject(new Error('暂时不能保存')));
    expect(document.body.textContent).toContain('暂时不能保存');
    expect(document.querySelector<HTMLInputElement>('input[type="datetime-local"]')!.value).toBe('2026-09-20T10:30');
    await click('保存');
    expect(mocks.updatePhoto).toHaveBeenCalledTimes(2);
    expect(mocks.updatePhoto).toHaveBeenLastCalledWith(1, {
      caption: '新的说明',
      taken_at: new Date('2026-09-20T10:30').toISOString(),
    });
  });

  it('只修改说明保留拍摄时间的秒和毫秒，刷新失败仍显示已保存内容并可单独重试加载', async () => {
    photos = [{ ...photo(1), taken_at: '2026-10-01T08:00:37.123Z', created_at: '2026-10-04T08:00:00Z' }];
    await render();
    await click('编辑');
    await fill('照片说明', '保存成功的说明');
    mocks.listPhotos.mockRejectedValueOnce(new Error('列表暂时不可用'));
    await click('保存');
    expect(mocks.updatePhoto).toHaveBeenCalledExactlyOnceWith(1, { caption: '保存成功的说明' });
    expect(photos[0]!.taken_at).toBe('2026-10-01T08:00:37.123Z');
    expect(document.querySelector('ul[aria-label="相册照片列表"]')!.textContent).toContain('保存成功的说明');
    expect(document.body.textContent).toContain('列表暂时不可用');
    await click('重试加载');
    expect(document.body.textContent).not.toContain('列表暂时不可用');
    expect(mocks.updatePhoto).toHaveBeenCalledTimes(1);
  });
});
