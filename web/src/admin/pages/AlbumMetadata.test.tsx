// @vitest-environment jsdom
import { act } from 'react';
import type { ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AlbumDto } from '../api/client';
import { AlbumsPage } from './Albums';
import { AlbumDetailPage } from './AlbumDetail';

const mocks = vi.hoisted(() => ({
  listAlbums: vi.fn(),
  listPhotos: vi.fn(),
  createAlbum: vi.fn(),
  updateAlbum: vi.fn(),
  getArticleGallery: vi.fn(),
  upload: vi.fn(),
}));
vi.mock('../api/client', async (original) => {
  const actual = await original<typeof import('../api/client')>();
  return { ...actual, adminApi: { ...actual.adminApi, ...mocks } };
});
vi.mock('../lib/upload', () => ({ uploadAlbumPhoto: mocks.upload, S3_NOT_CONFIGURED_MSG: '存储配置失效' }));

let root: ReturnType<typeof createRoot>;
let albums: AlbumDto[];
const album = (): AlbumDto => ({
  id: 1,
  name: '城市漫步',
  description: '记录街巷与建筑',
  slug: 'city',
  cover_url: null,
  cover_photo_id: null,
  photo_count: 0,
  created_at: '',
  updated_at: '',
});

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById('root')!);
  for (const mock of Object.values(mocks)) mock.mockReset();
  albums = [album()];
  mocks.listAlbums.mockImplementation(async () => ({ albums: albums.map((item) => ({ ...item })) }));
  mocks.listPhotos.mockResolvedValue({ photos: [] });
  mocks.getArticleGallery.mockResolvedValue({
    name: '文章相册',
    description: '自动收集已发布文章的图片',
    enabled: false,
    posts: [],
  });
  mocks.createAlbum.mockImplementation(async (input: { name: string; description: string }) => {
    const created = { ...album(), ...input, id: 2, slug: 'new-album' };
    albums.push(created);
    return created;
  });
  mocks.updateAlbum.mockImplementation(async (id: number, input: { name: string; description: string }) => {
    const current = albums.find((item) => item.id === id)!;
    Object.assign(current, input);
    return { ...current };
  });
});
afterEach(async () => {
  await act(() => root.unmount());
  vi.restoreAllMocks();
});

async function render(element: ReactNode, path = '/') {
  const router = createMemoryRouter([{ path: '/:id?', element }], { initialEntries: [path] });
  await act(() => root.render(<RouterProvider router={router} />));
}
function dialog() {
  return [...document.querySelectorAll<HTMLElement>('[role="dialog"]')].find((node) => !node.closest('[hidden]'));
}
function button(label: string, scope: ParentNode = document) {
  return [...scope.querySelectorAll<HTMLButtonElement>('button')].find((node) => node.textContent === label)!;
}
async function click(label: string, scope: ParentNode = document) {
  await act(() => button(label, scope).click());
}
async function edit(control: HTMLInputElement | HTMLTextAreaElement, value: string) {
  await act(() => {
    const prototype =
      control instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(prototype, 'value')!.set!.call(control, value);
    control.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
function fields() {
  return {
    name: dialog()!.querySelector<HTMLInputElement>('input')!,
    description: dialog()!.querySelector('textarea')!,
  };
}
function card() {
  return document.querySelector<HTMLAnchorElement>('a[href="/albums/1"]')!.closest('li')!;
}
function visibleNames() {
  return [...document.querySelectorAll<HTMLAnchorElement>('a[href^="/albums/"]')]
    .filter((link) => !link.closest('[hidden]'))
    .map((link) => link.textContent)
    .join(' ');
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
}
async function dismissWhileBusy() {
  const current = dialog()!;
  await act(() => {
    current.querySelector<HTMLButtonElement>('[aria-label="关闭弹窗"]')!.click();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  });
  expect(dialog()).toBe(current);
}

describe('普通相册名称与描述', () => {
  it('创建同时提交描述，等待期间保留输入并防重复和关闭；失败重试后清空', async () => {
    const creation = deferred<AlbumDto>();
    mocks.createAlbum.mockReturnValueOnce(creation.promise);
    await render(<AlbumsPage />);
    await click('新建相册');
    const controls = fields();
    await edit(controls.name, '  旅途  ');
    await edit(controls.description, '  山野\n与湖泊  ');
    const submit = button('创建相册', dialog());
    await act(() => {
      submit.click();
      submit.click();
    });
    expect(mocks.createAlbum).toHaveBeenCalledExactlyOnceWith({ name: '旅途', description: '山野\n与湖泊' });
    expect(controls.description.closest('fieldset')!.disabled).toBe(true);
    expect(controls.description.value).toBe('  山野\n与湖泊  ');
    await dismissWhileBusy();
    await act(() => creation.reject(new Error('相册保存失败')));
    expect(dialog()!.textContent).toContain('相册保存失败');
    expect(controls.description.value).toBe('  山野\n与湖泊  ');
    await edit(controls.description, '新的记录');
    await click('创建相册', dialog());
    expect(mocks.createAlbum).toHaveBeenCalledTimes(2);
    expect(mocks.createAlbum).toHaveBeenLastCalledWith({ name: '旅途', description: '新的记录' });
    expect(dialog()).toBeUndefined();
    expect(document.querySelector('[aria-label="共 3 条"]')).not.toBeNull();
    await click('新建相册');
    expect(fields().name.value).toBe('');
    expect(fields().description.value).toBe('');
  });

  it('描述可选，创建时留空保存为空字符串', async () => {
    await render(<AlbumsPage />);
    await click('新建相册');
    await edit(fields().name, '只写名称');
    await click('创建相册', dialog());
    expect(mocks.createAlbum).toHaveBeenCalledWith({ name: '只写名称', description: '' });
  });

  it.each(['cards', 'detail'])('%s编辑预填名称和描述，失败保留输入，可清除描述并重试', async (location) => {
    const saving = deferred<AlbumDto>();
    mocks.updateAlbum.mockReturnValueOnce(saving.promise);
    await render(location === 'cards' ? <AlbumsPage /> : <AlbumDetailPage />, location === 'cards' ? '/' : '/1');
    const trigger = button('编辑信息', location === 'cards' ? card() : document);
    await act(() => {
      trigger.focus();
      trigger.click();
    });
    const controls = fields();
    expect(controls.name.value).toBe('城市漫步');
    expect(controls.description.value).toBe('记录街巷与建筑');
    await edit(controls.name, '新的相册名');
    await edit(controls.description, '新的介绍');
    const submit = button('保存信息', dialog());
    await act(() => {
      submit.click();
      submit.click();
    });
    expect(mocks.updateAlbum).toHaveBeenCalledExactlyOnceWith(1, { name: '新的相册名', description: '新的介绍' });
    expect(controls.description.closest('fieldset')!.disabled).toBe(true);
    await dismissWhileBusy();
    if (location === 'detail') expect(button('上传照片或视频').disabled).toBe(true);
    await act(() => saving.reject(new Error('暂时不能保存')));
    expect(controls.name.value).toBe('新的相册名');
    expect(controls.description.value).toBe('新的介绍');
    expect(dialog()!.textContent).toContain('暂时不能保存');
    await edit(controls.description, '');
    await click('保存信息', dialog());
    expect(mocks.updateAlbum).toHaveBeenCalledTimes(2);
    expect(mocks.updateAlbum).toHaveBeenLastCalledWith(1, { name: '新的相册名', description: '' });
    expect(dialog()).toBeUndefined();
    expect(document.activeElement).toBe(trigger);
    expect(document.querySelector('header')!.textContent + (location === 'cards' ? card().textContent : '')).toContain(
      '新的相册名',
    );
    expect(location === 'cards' ? card().textContent : document.querySelector('header')!.textContent).not.toContain(
      '记录街巷与建筑',
    );
    await click('编辑信息', location === 'cards' ? card() : document);
    expect(fields().description.value).toBe('');
  });

  it('卡片显示普通描述，搜索包含描述并且不发起保存或额外请求', async () => {
    await render(<AlbumsPage />);
    expect(card().textContent).toContain('记录街巷与建筑');
    await edit(document.querySelector<HTMLInputElement>('input[aria-label="搜索相册"]')!, '建筑');
    expect(visibleNames()).toContain('城市漫步');
    expect(visibleNames()).not.toContain('文章相册');
    expect(mocks.listAlbums).toHaveBeenCalledTimes(1);
    expect(mocks.getArticleGallery).toHaveBeenCalledTimes(1);
    expect(mocks.updateAlbum).not.toHaveBeenCalled();
    expect(mocks.createAlbum).not.toHaveBeenCalled();
  });

  it('详情头部显示相册名称与描述', async () => {
    await render(<AlbumDetailPage />, '/1');
    expect(document.querySelector('header')!.textContent).toContain('城市漫步');
    expect(document.querySelector('header')!.textContent).toContain('记录街巷与建筑');
  });

  it('没有普通相册仍显示系统卡片且计数为1，只在所有卡片均不匹配时显示空搜索', async () => {
    albums = [];
    await render(<AlbumsPage />);
    expect(document.querySelector('[aria-label="共 1 条"]')).not.toBeNull();
    expect(visibleNames()).toContain('文章相册');
    expect(document.body.textContent).not.toContain('暂无相册');
    expect(document.body.textContent).not.toContain('没有找到匹配的相册');
    const search = document.querySelector<HTMLInputElement>('input[aria-label="搜索相册"]')!;
    await edit(search, '不存在的相册');
    expect(visibleNames().trim()).toBe('');
    expect(document.body.textContent).toContain('没有找到匹配的相册');
    await edit(search, '文章');
    expect(visibleNames()).toContain('文章相册');
    expect(document.body.textContent).not.toContain('没有找到匹配的相册');
    expect(mocks.getArticleGallery).toHaveBeenCalledTimes(1);
  });
});
