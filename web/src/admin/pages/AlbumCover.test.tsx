// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AlbumDto, PhotoDto } from '../api/client';
import { AlbumsPage } from './Albums';

const mocks = vi.hoisted(() => ({
  listAlbums: vi.fn(),
  listPhotos: vi.fn(),
  updateAlbum: vi.fn(),
  setAlbumCover: vi.fn(),
  getArticleGallery: vi.fn(),
}));
vi.mock('../api/client', async (original) => {
  const actual = await original<typeof import('../api/client')>();
  return { ...actual, adminApi: { ...actual.adminApi, ...mocks } };
});

let root: ReturnType<typeof createRoot>;
let albums: AlbumDto[];
let photos: PhotoDto[];
const album = (id = 1): AlbumDto => ({
  id,
  name: `相册 ${id}`,
  description: '原描述',
  slug: `album-${id}`,
  cover_photo_id: null,
  cover_url: null,
  photo_count: 3,
  created_at: '',
  updated_at: '',
});
const photo = (id: number, album_id = 1): PhotoDto => ({
  id,
  album_id,
  s3_key: String(id),
  url: `/poster-${id}.webp`,
  thumb_url: `/thumb-${id}.webp`,
  caption: `照片 ${id}`,
  taken_at: null,
  created_at: '',
  sort_order: id,
  media_type: id === 2 ? 'video' : id === 3 ? 'live_photo' : 'image',
  video_url: `/video-${id}.mp4`,
});

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById('root')!);
  for (const mock of Object.values(mocks)) mock.mockReset();
  albums = [album()];
  photos = [photo(1), photo(2), photo(3)];
  mocks.listAlbums.mockImplementation(async () => ({ albums: albums.map((album) => ({ ...album })) }));
  mocks.listPhotos.mockImplementation(async (id: number) => ({
    photos: photos.filter((photo) => photo.album_id === id),
  }));
  mocks.getArticleGallery.mockResolvedValue({ name: '文章相册', description: '', enabled: false, posts: [] });
  mocks.updateAlbum.mockImplementation(async (id: number, patch: Partial<AlbumDto>) => {
    Object.assign(
      albums.find((album) => album.id === id)!,
      patch,
    );
    return { ...albums.find((album) => album.id === id)! };
  });
  mocks.setAlbumCover.mockImplementation(async (id: number, photoId: number) => {
    const selected = photos.find((photo) => photo.id === photoId)!;
    Object.assign(
      albums.find((album) => album.id === id)!,
      { cover_photo_id: photoId, cover_url: selected.thumb_url || selected.url },
    );
    return { ok: true };
  });
});
afterEach(async () => {
  await act(() => root.unmount());
  vi.restoreAllMocks();
});

async function render() {
  const router = createMemoryRouter([{ path: '/', element: <AlbumsPage /> }]);
  await act(() => root.render(<RouterProvider router={router} />));
}
function row(id = 1) {
  return document.querySelector(`a[href="/albums/${id}"]`)!.closest('li')!;
}
function dialog() {
  return [...document.querySelectorAll<HTMLElement>('[role="dialog"]')].find((node) => !node.closest('[hidden]'))!;
}
function button(label: string, scope: ParentNode = document) {
  return [...scope.querySelectorAll<HTMLButtonElement>('button')].find((button) => button.textContent === label)!;
}
async function click(label: string, scope: ParentNode = document) {
  await act(() => button(label, scope).click());
}
async function choose(id: number) {
  await act(() => dialog().querySelector<HTMLButtonElement>(`[aria-label="选择封面：照片 ${id}"]`)!.click());
}
async function editName(value: string) {
  const input = dialog().querySelector<HTMLInputElement>('input')!;
  await act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
function deferred<T>() {
  let resolve!: (value: T) => void, reject!: (error: unknown) => void;
  const promise = new Promise<T>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
}

describe('相册列表编辑封面', () => {
  it('普通与系统相册缩略图链接获得键盘焦点时预览，移到标题链接即关闭', async () => {
    albums[0].cover_url = '/album-cover.webp';
    mocks.getArticleGallery.mockResolvedValue({
      name: '文章相册',
      description: '',
      enabled: false,
      posts: [
        {
          id: 10,
          slug: 'article',
          title: '文章',
          cover_url: '/article-cover.png',
          content_md: '',
          published_at: '2026-10-04',
        },
      ],
    });
    await render();
    for (const [href, source] of [
      ['/albums/1', '/album-cover.webp'],
      ['/albums/article-images', '/article-cover.png'],
    ]) {
      const links = [...document.querySelectorAll<HTMLAnchorElement>(`a[href="${href}"]`)];
      const thumbnail = links.find((link) => link.querySelector('img'))!;
      const title = links.find((link) => !link.querySelector('img'))!;
      await act(() => thumbnail.focus());
      expect(document.activeElement).toBe(thumbnail);
      expect(document.querySelector('[data-thumbnail-preview] img')!.getAttribute('src')).toBe(source);
      expect(document.querySelector('[data-thumbnail-preview]')!.getAttribute('aria-hidden')).toBe('true');
      await act(() => title.focus());
      expect(document.querySelector('[data-thumbnail-preview]')).toBeNull();
    }
  });

  it('列表采用小缩略图，选择暂存，保存名称与封面后更新列表', async () => {
    await render();
    expect(document.querySelector('ul')!.contains(row())).toBe(true);
    expect(row().querySelector('img')).toBeNull();
    await click('编辑信息', row());
    expect(mocks.listPhotos).toHaveBeenCalledExactlyOnceWith(1);
    await editName('  新相册  ');
    await choose(2);
    expect(mocks.updateAlbum).not.toHaveBeenCalled();
    expect(mocks.setAlbumCover).not.toHaveBeenCalled();
    expect(dialog().querySelector('video')).toBeNull();
    await click('保存信息', dialog());
    expect(mocks.updateAlbum).toHaveBeenCalledExactlyOnceWith(1, { name: '新相册', description: '原描述' });
    expect(mocks.setAlbumCover).toHaveBeenCalledExactlyOnceWith(1, 2);
    expect(dialog()).toBeUndefined();
    expect(row().textContent).toContain('新相册');
    expect(row().querySelector('img')!.getAttribute('src')).toBe('/thumb-2.webp');
  });

  it('仅更换封面不重复更新名称描述，保存期间防重复并禁止关闭和选择', async () => {
    const saving = deferred<{ ok: boolean }>();
    mocks.setAlbumCover.mockReturnValueOnce(saving.promise);
    await render();
    await click('编辑信息', row());
    await choose(3);
    const submit = button('保存信息', dialog());
    await act(() => {
      submit.click();
      submit.click();
    });
    expect(mocks.updateAlbum).not.toHaveBeenCalled();
    expect(mocks.setAlbumCover).toHaveBeenCalledExactlyOnceWith(1, 3);
    expect(submit.disabled).toBe(true);
    expect(dialog().querySelector<HTMLButtonElement>('[aria-label="选择封面：照片 2"]')!.disabled).toBe(true);
    await act(() => {
      dialog().querySelector<HTMLButtonElement>('[aria-label="关闭弹窗"]')!.click();
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(dialog()).toBeDefined();
    await act(() => saving.resolve({ ok: true }));
    expect(dialog()).toBeUndefined();
  });

  it('名称成功而封面失败时保留输入，重试只提交未保存封面', async () => {
    mocks.setAlbumCover.mockRejectedValueOnce(new Error('暂时断线'));
    await render();
    await click('编辑信息', row());
    await editName('新的名称');
    await choose(2);
    await click('保存信息', dialog());
    expect(dialog().textContent).toContain('封面保存失败：暂时断线');
    expect(dialog().querySelector('input')!.value).toBe('新的名称');
    expect(dialog().querySelector('[aria-label="选择封面：照片 2"]')!.getAttribute('aria-pressed')).toBe('true');
    await click('保存信息', dialog());
    expect(mocks.updateAlbum).toHaveBeenCalledTimes(1);
    expect(mocks.setAlbumCover).toHaveBeenCalledTimes(2);
    expect(dialog()).toBeUndefined();
    expect(row().querySelector('img')!.getAttribute('src')).toBe('/thumb-2.webp');
  });

  it('名称保存失败时不会提交封面；重试保留所选实况封面', async () => {
    mocks.updateAlbum.mockRejectedValueOnce(new Error('信息保存失败'));
    await render();
    await click('编辑信息', row());
    await editName('旅行');
    await choose(3);
    await click('保存信息', dialog());
    expect(mocks.setAlbumCover).not.toHaveBeenCalled();
    expect(dialog().textContent).toContain('信息保存失败');
    await click('保存信息', dialog());
    expect(mocks.updateAlbum).toHaveBeenCalledTimes(2);
    expect(mocks.setAlbumCover).toHaveBeenCalledExactlyOnceWith(1, 3);
  });

  it('两项都已保存但刷新失败时保留弹窗，重试只刷新列表', async () => {
    await render();
    await click('编辑信息', row());
    await editName('已保存名称');
    await choose(2);
    mocks.listAlbums.mockRejectedValueOnce(new Error('加载失败'));
    await click('保存信息', dialog());
    expect(dialog().textContent).toContain('信息已保存，列表刷新失败');
    expect(dialog().querySelector('input')!.value).toBe('已保存名称');
    await click('保存信息', dialog());
    expect(mocks.updateAlbum).toHaveBeenCalledOnce();
    expect(mocks.setAlbumCover).toHaveBeenCalledOnce();
    expect(dialog()).toBeUndefined();
    expect(row().querySelector('img')!.getAttribute('src')).toBe('/thumb-2.webp');
  });

  it('加载失败可以重试，空相册仍可保存名称且不会提交封面', async () => {
    photos = [];
    mocks.listPhotos.mockRejectedValueOnce(new Error('图片无法加载'));
    await render();
    await click('编辑信息', row());
    expect(dialog().textContent).toContain('图片无法加载');
    await click('重试加载封面', dialog());
    expect(dialog().textContent).toContain('此相册暂无照片');
    await editName('空相册');
    await click('保存信息', dialog());
    expect(mocks.updateAlbum).toHaveBeenCalledExactlyOnceWith(1, { name: '空相册', description: '原描述' });
    expect(mocks.setAlbumCover).not.toHaveBeenCalled();
  });

  it('关闭后切换相册时忽略旧照片响应，并保留新相册已有封面', async () => {
    const first = deferred<{ photos: PhotoDto[] }>();
    mocks.listPhotos.mockReturnValueOnce(first.promise);
    albums.push({ ...album(2), cover_photo_id: 20, cover_url: '/thumb-20.webp' });
    photos.push(photo(20, 2));
    await render();
    await click('编辑信息', row());
    expect(dialog().textContent).toContain('正在加载');
    await click('取消', dialog());
    await click('编辑信息', row(2));
    await act(() => first.resolve({ photos: [photo(1)] }));
    expect(dialog().querySelector('[aria-label="选择封面：照片 1"]')).toBeNull();
    expect(dialog().querySelector('[aria-label="选择封面：照片 20"]')!.getAttribute('aria-pressed')).toBe('true');
    await editName('相册二');
    await click('保存信息', dialog());
    expect(mocks.updateAlbum).toHaveBeenCalledExactlyOnceWith(2, { name: '相册二', description: '原描述' });
    expect(mocks.setAlbumCover).not.toHaveBeenCalled();
  });
});
