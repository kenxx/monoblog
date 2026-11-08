// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PhotoDto } from '../api/client';
import { AlbumPhotoList } from './AlbumPhotoList';

let root: ReturnType<typeof createRoot>;
const view = vi.fn(),
  edit = vi.fn(),
  remove = vi.fn();
function photo(patch: Partial<PhotoDto> = {}): PhotoDto {
  return {
    id: 1,
    album_id: 1,
    s3_key: 'one',
    url: '/uploads/one.webp',
    thumb_url: '/uploads/thumb.webp',
    caption: '湖边',
    taken_at: '2024-04-06T12:30:00+08:00',
    sort_order: 0,
    created_at: '2026-10-04T06:18:00Z',
    ...patch,
  };
}
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById('root')!);
  vi.clearAllMocks();
});
afterEach(async () => {
  await act(() => root.unmount());
});
async function render(photos: PhotoDto[], disabled = false) {
  await act(() =>
    root.render(<AlbumPhotoList photos={photos} disabled={disabled} onView={view} onEdit={edit} onDelete={remove} />),
  );
}
function button(name: string) {
  return [...document.querySelectorAll('button')].find(
    (element) => (element.getAttribute('aria-label') ?? element.textContent) === name,
  )!;
}

describe('相册照片列表', () => {
  it('日期是每行主标题，拍摄时间优先并回退创建时间，不增加封面和手动排序操作', async () => {
    await render([
      photo(),
      photo({ id: 2, caption: '山景', taken_at: 'invalid' }),
      photo({ id: 3, caption: '', taken_at: null, created_at: '' }),
    ]);
    const rows = [...document.querySelectorAll('[aria-label="相册照片列表"] > li')];
    expect(rows).toHaveLength(3);
    expect(rows[0].querySelector('time')?.dateTime).toBe('2024-04-06T04:30:00.000Z');
    expect(rows[0].textContent).toContain('拍摄时间');
    expect(rows[1].querySelector('time')?.dateTime).toBe('2026-10-04T06:18:00.000Z');
    expect(rows[1].textContent).toContain('创建时间');
    expect(rows[2].textContent).toContain('时间未知');
    expect(rows[2].textContent).toContain('照片 3');
    expect(rows[2].querySelector('time')).toBeNull();
    expect(document.body.textContent).not.toMatch(/设为封面|上移|下移/);
  });

  it('使用静态缩略图展示视频和实况类型，点击仍把原照片交给完整查看', async () => {
    const video = photo({ media_type: 'video', duration_ms: 3200, video_url: '/uploads/movie.mp4' });
    const live = photo({ id: 2, media_type: 'live_photo', caption: '实况', video_url: '/uploads/live.mp4' });
    await render([video, live]);
    expect(document.querySelector('video')).toBeNull();
    expect(document.querySelector('img')?.getAttribute('src')).toBe(video.thumb_url);
    expect(document.body.textContent).toContain('视频 0:03');
    expect(document.body.textContent).toContain('实况照片');
    await act(() => button('查看视频：湖边').click());
    expect(view).toHaveBeenCalledExactlyOnceWith(video);
    await act(() => button('编辑').click());
    expect(edit).toHaveBeenCalledExactlyOnceWith(video);
    await act(() => button('删除').click());
    expect(remove).toHaveBeenCalledExactlyOnceWith(video);
  });

  it('处理期间禁用全部行操作，不能再次查看、编辑或删除', async () => {
    await render([photo()], true);
    const buttons = [...document.querySelectorAll('button')];
    expect(buttons).toHaveLength(3);
    expect(buttons.every((element) => element.disabled)).toBe(true);
    await act(() => buttons.forEach((element) => element.click()));
    expect(view).not.toHaveBeenCalled();
    expect(edit).not.toHaveBeenCalled();
    expect(remove).not.toHaveBeenCalled();
  });

  it('缺少静态预览时列表和键盘放大预览使用静态占位，查看仍保留原媒体', async () => {
    const animated = photo({ url: '/uploads/original.gif', thumb_url: '' });
    await render([animated]);
    const thumbnail = document.querySelector('img')!.getAttribute('src');
    expect(thumbnail).toMatch(/^data:image\/svg\+xml,/);
    await act(() => button('查看图片：湖边').focus());
    expect(document.querySelector('[data-thumbnail-preview] img')!.getAttribute('src')).toBe(thumbnail);
    await act(() => button('查看图片：湖边').click());
    expect(view).toHaveBeenCalledExactlyOnceWith(animated);
  });
});
