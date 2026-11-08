// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PhotoDto } from '../api/client';
import { AlbumCoverPicker } from './AlbumCoverPicker';

let root: ReturnType<typeof createRoot>;
const photo = (id: number, media_type: PhotoDto['media_type'] = 'image'): PhotoDto => ({
  id,
  album_id: 1,
  s3_key: String(id),
  url: `/poster-${id}.webp`,
  thumb_url: `/thumb-${id}.webp`,
  caption: `照片 ${id}`,
  sort_order: id,
  taken_at: null,
  created_at: '',
  media_type,
  original_url: `/original-${id}`,
  video_url: `/motion-${id}.mp4`,
  duration_ms: 1200,
});
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById('root')!);
});
afterEach(async () => {
  await act(() => root.unmount());
});

describe('相册封面选择', () => {
  it('视频和实况使用静态缩略图，旧照片缺少缩略图时使用图片地址', async () => {
    const choices = [photo(1), photo(2, 'video'), photo(3, 'live_photo')];
    choices[0].thumb_url = '';
    const onChange = vi.fn();
    await act(() => root.render(<AlbumCoverPicker photos={choices} value={2} onChange={onChange} />));
    expect([...document.querySelectorAll('img')].map((image) => image.getAttribute('src'))).toEqual([
      '/poster-1.webp',
      '/thumb-2.webp',
      '/thumb-3.webp',
    ]);
    expect(document.querySelector('video')).toBeNull();
    expect(document.querySelector('[aria-label="选择封面：照片 2"]')!.getAttribute('aria-pressed')).toBe('true');
    await act(() => document.querySelector<HTMLButtonElement>('[aria-label="选择封面：照片 3"]')!.click());
    expect(onChange).toHaveBeenCalledExactlyOnceWith(3);
    // 受控组件保留调用方已提交的选择，直到本地表单更新。
    expect(document.querySelector('[aria-label="选择封面：照片 2"]')!.getAttribute('aria-pressed')).toBe('true');
  });

  it('空状态、加载失败重试和忙碌期间禁止选择', async () => {
    const onChange = vi.fn(),
      retry = vi.fn();
    await act(() => root.render(<AlbumCoverPicker photos={[]} value={null} onChange={onChange} />));
    expect(document.body.textContent).toContain('此相册暂无照片');
    await act(() => root.render(<AlbumCoverPicker photos={[photo(1)]} value={null} onChange={onChange} loading />));
    expect(document.querySelector('[role="status"]')!.textContent).toContain('正在加载');
    expect(document.querySelector('img')).toBeNull();
    await act(() =>
      root.render(<AlbumCoverPicker photos={[]} value={null} onChange={onChange} error="网络不可用" onRetry={retry} />),
    );
    await act(() => document.querySelector<HTMLButtonElement>('button')!.click());
    expect(retry).toHaveBeenCalledOnce();
    expect(document.body.textContent).toContain('网络不可用');
    await act(() => root.render(<AlbumCoverPicker photos={[photo(1)]} value={null} onChange={onChange} disabled />));
    const choice = document.querySelector<HTMLButtonElement>('[aria-label="选择封面：照片 1"]')!;
    expect(choice.disabled).toBe(true);
    await act(() => choice.click());
    expect(onChange).not.toHaveBeenCalled();
  });

  it('没有静态预览的旧动画提供占位，不能设置相册封面', async () => {
    const animated = { ...photo(1), url: '/animated.gif', thumb_url: '' };
    const onChange = vi.fn();
    await act(() => root.render(<AlbumCoverPicker photos={[animated]} value={null} onChange={onChange} />));
    expect(document.querySelector('img')!.getAttribute('src')).toMatch(/^data:image\/svg\+xml,/);
    const choice = document.querySelector<HTMLButtonElement>('[aria-label="选择封面：照片 1"]')!;
    expect(choice.disabled).toBe(true);
    expect(choice.title).toContain('缺少静态预览');
    await act(() => choice.click());
    expect(onChange).not.toHaveBeenCalled();
  });
});
