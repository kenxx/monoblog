// @vitest-environment jsdom
import { act } from 'react';
import type { ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PhotoDto, PostDto } from '../api/client';
import { ArticleListPage } from './ArticleList';
import { CommentsPage } from './Comments';
import { ContentPage } from './Content';
import { AlbumDetailPage } from './AlbumDetail';
import { AlbumsPage } from './Albums';

const mocks = vi.hoisted(() => ({
  listPosts: vi.fn(),
  listComments: vi.fn(),
  listPages: vi.fn(),
  updatePost: vi.fn(),
  reorderPages: vi.fn(),
  publishPost: vi.fn(),
  unpublishPost: vi.fn(),
  deletePost: vi.fn(),
  triggerBuild: vi.fn(),
  listPhotos: vi.fn(),
  updatePhoto: vi.fn(),
  addPhoto: vi.fn(),
  upload: vi.fn(),
  listCategories: vi.fn(),
  listTags: vi.fn(),
  listAlbums: vi.fn(),
  getArticleGallery: vi.fn(),
  createCategory: vi.fn(),
  createTag: vi.fn(),
  createAlbum: vi.fn(),
}));
vi.mock('../api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../api/client')>();
  return {
    ...actual,
    adminApi: {
      ...actual.adminApi,
      ...mocks,
    },
  };
});
vi.mock('../lib/album-media', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/album-media')>();
  return { ...actual, uploadAlbumMedia: mocks.upload };
});
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById('root')!);
  for (const mock of Object.values(mocks)) mock.mockReset();
  mocks.triggerBuild.mockResolvedValue({ ok: true });
  mocks.listCategories.mockResolvedValue({ categories: [] });
  mocks.listTags.mockResolvedValue({ tags: [] });
  mocks.listAlbums.mockResolvedValue({ albums: [{ id: 1, name: '相册', slug: 'album' }] });
  mocks.getArticleGallery.mockResolvedValue({
    name: '文章相册',
    description: '自动收集已发布文章的封面与正文图片，点击图片可阅读原文。',
    enabled: false,
    posts: [],
  });
  mocks.createCategory.mockResolvedValue({ id: 2 });
  mocks.createTag.mockResolvedValue({ id: 2 });
  mocks.createAlbum.mockResolvedValue({ id: 2 });
});
afterEach(async () => {
  await act(() => root.unmount());
  vi.restoreAllMocks();
});

async function render(element: ReactNode, path = '/') {
  const router = createMemoryRouter([{ path: '/:id?', element }], { initialEntries: [path] });
  await act(() => root.render(<RouterProvider router={router} />));
}
async function click(label: string, scope: ParentNode = document) {
  await act(() =>
    Array.from(scope.querySelectorAll('button'))
      .find((b) => b.textContent === label)!
      .click(),
  );
}
function visibleDialog() {
  return [...document.querySelectorAll<HTMLElement>('[role="dialog"]')].find((dialog) => !dialog.closest('[hidden]'));
}
async function inputValue(placeholder: string, value: string) {
  const input = document.querySelector<HTMLInputElement>(`[placeholder="${placeholder}"]`)!;
  await act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  return {
    promise: new Promise<T>((done, fail) => {
      resolve = done;
      reject = fail;
    }),
    resolve: (value: T) => resolve(value),
    reject: (reason: unknown) => reject(reason),
  };
}
const post = (id: number, status: 'draft' | 'published' = 'draft') =>
  ({
    id,
    title: `文章 ${id}`,
    slug: `post-${id}`,
    summary: '',
    status,
    nav_order: 0,
    is_page: true,
    revision: 1,
  }) as PostDto;
const photo = (id: number) =>
  ({
    id,
    album_id: 1,
    caption: `照片 ${id}`,
    url: `https://cdn/${id}.jpg`,
    thumb_url: null,
    taken_at: null,
    sort_order: 0,
  }) as PhotoDto;

async function articleList(status: 'draft' | 'published' = 'draft') {
  const posts = [post(1, status)];
  mocks.listPosts.mockImplementation(async () => ({ posts: posts.map((p) => ({ ...p })), total: posts.length }));
  mocks.publishPost.mockImplementation(async () => {
    posts[0].status = 'published';
    return { ...posts[0] };
  });
  mocks.unpublishPost.mockImplementation(async () => {
    posts[0].status = 'draft';
    return { ...posts[0] };
  });
  mocks.deletePost.mockImplementation(async () => {
    posts.splice(0);
  });
  await render(<ArticleListPage />);
}

describe('后台列表与排序', () => {
  it.each([
    ['分类', 'createCategory', '如：技术', '新建分类'],
    ['标签', 'createTag', '如：随笔', '新建标签'],
    ['相册', 'createAlbum', '如：2026 旅行', '新建相册'],
  ] as const)('%s创建等待期间禁用输入并防重复提交，失败后可以修改再重试', async (kind, method, placeholder, label) => {
    const creation = deferred<unknown>();
    mocks[method].mockReturnValueOnce(creation.promise);
    await render(kind === '相册' ? <AlbumsPage /> : <ContentPage />);
    if (kind === '标签') await click('标签');
    const trigger = Array.from(document.querySelectorAll('button')).find((button) => button.textContent === label)!;
    await act(() => {
      trigger.focus();
      trigger.click();
    });
    const dialog = visibleDialog()!;
    expect(dialog).toBeDefined();
    await inputValue(placeholder, '初次名称');
    const submitLabel = `创建${kind}`;
    const button = Array.from(dialog.querySelectorAll('button')).find((b) => b.textContent === submitLabel)!;
    await act(() => {
      button.click();
      button.click();
    });
    expect(mocks[method]).toHaveBeenCalledTimes(1);
    expect(button.disabled).toBe(true);
    const input = document.querySelector<HTMLInputElement>(`[placeholder="${placeholder}"]`)!;
    expect(document.activeElement).toBe(input);
    expect(input.closest('fieldset')!.disabled).toBe(true);
    expect(input.value).toBe('初次名称');
    await act(() => {
      dialog.querySelector<HTMLButtonElement>('[aria-label="关闭弹窗"]')!.click();
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(visibleDialog()).toBe(dialog);
    await act(() => creation.reject(new Error('创建失败，请重试')));
    expect(button.disabled).toBe(false);
    expect(input.closest('fieldset')!.disabled).toBe(false);
    expect(input.value).toBe('初次名称');
    expect(document.body.textContent).toContain('创建失败，请重试');
    await inputValue(placeholder, '重试名称');
    await click(submitLabel, dialog);
    expect(mocks[method]).toHaveBeenCalledTimes(2);
    expect(mocks[method]).toHaveBeenLastCalledWith(expect.objectContaining({ name: '重试名称' }));
    expect(visibleDialog()).toBeUndefined();
    expect(document.activeElement).toBe(trigger);
    await click(label);
    expect(visibleDialog()).toBeDefined();
    expect(document.querySelector<HTMLInputElement>(`[placeholder="${placeholder}"]`)!.value).toBe('');
  });

  it('切换文章筛选后迟到的旧响应不会覆盖当前列表', async () => {
    const first = deferred<{ posts: PostDto[]; total: number }>();
    const second = deferred<{ posts: PostDto[]; total: number }>();
    mocks.listPosts.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    await render(<ArticleListPage />);
    await click('草稿');
    await act(() => second.resolve({ posts: [post(2)], total: 1 }));
    await act(() => first.resolve({ posts: [post(1, 'published')], total: 1 }));
    expect(document.body.textContent).toContain('文章 2');
    expect(document.body.textContent).not.toContain('文章 1');
  });

  it('列表发布保存状态后立即更新网站，等待期间禁用操作且连续点击不会重复发布', async () => {
    const publication = deferred<{ ok: boolean }>();
    mocks.triggerBuild.mockReturnValueOnce(publication.promise);
    await articleList();
    const publish = Array.from(document.querySelectorAll('button')).find((b) => b.textContent === '发布')!;
    await act(() => {
      publish.click();
      publish.click();
    });
    expect(mocks.publishPost).toHaveBeenCalledTimes(1);
    expect(mocks.publishPost).toHaveBeenCalledWith(1, expect.any(Number));
    expect(mocks.triggerBuild).toHaveBeenCalledTimes(1);
    expect(document.body.textContent).toContain('已标记发布');
    expect(document.body.textContent).not.toContain('已发布到网站');
    expect(Array.from(document.querySelectorAll('button')).every((b) => b.disabled)).toBe(true);
    expect(document.querySelector('input')!.disabled).toBe(true);
    await act(() => publication.resolve({ ok: true }));
    expect(document.body.textContent).toContain('已发布到网站');
    expect(Array.from(document.querySelectorAll('button')).find((b) => b.textContent === '撤回')!.disabled).toBe(false);
  });

  it.each(['failed-result', 'network-error'])(
    '列表发布网站失败时刷新内容状态，独立重试不重复切换：%s',
    async (failure) => {
      if (failure === 'failed-result') mocks.triggerBuild.mockResolvedValueOnce({ ok: false, log: 'server internals' });
      else mocks.triggerBuild.mockRejectedValueOnce(new Error('network details'));
      await articleList();
      await click('发布');
      expect(document.body.textContent).toContain('已标记发布');
      expect(document.body.textContent).toContain('内容已保存，网站更新失败，请重试');
      expect(document.body.textContent).not.toMatch(/server internals|network details|已发布到网站/);
      await click('重试网站更新');
      expect(mocks.publishPost).toHaveBeenCalledTimes(1);
      expect(mocks.unpublishPost).not.toHaveBeenCalled();
      expect(mocks.triggerBuild).toHaveBeenCalledTimes(2);
      expect(document.body.textContent).toContain('已发布到网站');
      expect(document.body.textContent).not.toContain('重试网站更新');
    },
  );

  it('撤回后网站失败仍显示草稿，重试只更新网站', async () => {
    mocks.triggerBuild.mockResolvedValueOnce({ ok: false });
    await articleList('published');
    await click('撤回');
    expect(mocks.unpublishPost).toHaveBeenCalledWith(1, expect.any(Number));
    expect(document.querySelector('li')!.textContent).toContain('草稿');
    expect(document.body.textContent).toContain('内容已撤回，网站更新失败，请重试');
    await click('重试网站更新');
    expect(mocks.unpublishPost).toHaveBeenCalledTimes(1);
    expect(mocks.triggerBuild).toHaveBeenCalledTimes(2);
    expect(document.body.textContent).toContain('已从网站撤回');
  });

  it('删除已发布文章后网站失败仍从列表移除，重试不会再次删除', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    mocks.triggerBuild.mockResolvedValueOnce({ ok: false });
    await articleList('published');
    await click('删除');
    expect(mocks.deletePost).toHaveBeenCalledWith(1, expect.any(Number));
    expect(document.body.textContent).not.toContain('文章 1');
    expect(document.body.textContent).toContain('内容已删除，网站更新失败，请重试');
    await click('重试网站更新');
    expect(mocks.deletePost).toHaveBeenCalledTimes(1);
    expect(mocks.triggerBuild).toHaveBeenCalledTimes(2);
    expect(document.body.textContent).toContain('已从网站删除');
  });

  it('删除未发布的草稿不更新网站', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    await articleList();
    await click('删除');
    expect(mocks.deletePost).toHaveBeenCalledTimes(1);
    expect(mocks.triggerBuild).not.toHaveBeenCalled();
    expect(document.body.textContent).toContain('草稿已删除');
  });

  it('数据库发布失败时保留草稿且不尝试更新网站', async () => {
    await articleList();
    mocks.publishPost.mockRejectedValueOnce(new Error('内容保存失败'));
    await click('发布');
    expect(mocks.triggerBuild).not.toHaveBeenCalled();
    expect(document.querySelector('li')!.textContent).toContain('草稿');
    expect(document.body.textContent).toContain('内容保存失败');
    expect(document.body.textContent).not.toContain('重试网站更新');
  });

  it('切换评论分组后迟到的旧响应不会覆盖当前列表', async () => {
    const first = deferred<{ comments: unknown[] }>();
    const second = deferred<{ comments: unknown[] }>();
    mocks.listComments.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    await render(<CommentsPage />);
    await click('已通过');
    const comment = {
      id: 1,
      post_title: '文章',
      author_name: '作者',
      status: 'approved',
      content: '当前分组',
      created_at: '2026-10-01',
    };
    await act(() => second.resolve({ comments: [comment] }));
    await act(() => first.resolve({ comments: [{ ...comment, content: '旧分组', status: 'pending' }] }));
    expect(document.body.textContent).toContain('当前分组');
    expect(document.body.textContent).not.toContain('旧分组');
  });

  it('导航页默认排序值相同时仍能上下移动', async () => {
    const pages = [post(1), post(2), post(3)];
    mocks.listPages.mockImplementation(async () => ({ pages: pages.map((p) => ({ ...p })) }));
    mocks.reorderPages.mockImplementation(async (ids: number[]) => {
      const ordered = ids.map((id, nav_order) => ({ ...pages.find((page) => page.id === id)!, nav_order }));
      pages.splice(0, pages.length, ...ordered);
      return { pages: ordered };
    });
    await render(<ContentPage />);
    await click('导航页');
    await click('下移');
    expect(mocks.reorderPages).toHaveBeenCalledExactlyOnceWith([2, 1, 3]);
    expect(mocks.updatePost).not.toHaveBeenCalled();
    expect(Array.from(document.querySelectorAll('li a')).map((a) => a.textContent)).toEqual([
      '文章 2',
      '文章 1',
      '文章 3',
    ]);
  });

  it('照片按拍摄时间展示，缺失或无效时用创建时间，不再提供排序和设封面操作', async () => {
    const photos = [
      { ...photo(1), taken_at: '2026-09-01T08:00:00Z', created_at: '2026-10-04T08:00:00Z' },
      { ...photo(2), taken_at: null, created_at: '2026-10-02T08:00:00Z' },
      { ...photo(3), taken_at: 'invalid', created_at: '2026-10-01T08:00:00Z' },
    ];
    mocks.listPhotos.mockImplementation(async () => ({ photos: photos.map((p) => ({ ...p })) }));
    mocks.updatePhoto.mockImplementation(async (id: number, patch: Partial<PhotoDto>) => {
      const p = photos.find((item) => item.id === id)!;
      Object.assign(p, patch);
      return p;
    });
    await render(<AlbumDetailPage />, '/1');
    expect(Array.from(document.querySelectorAll<HTMLImageElement>('li img')).map((image) => image.alt)).toEqual([
      '照片 2',
      '照片 3',
      '照片 1',
    ]);
    expect(document.querySelector('button[title="下移"]')).toBeNull();
    expect(document.body.textContent).not.toContain('设封面');
    expect(document.body.textContent).toContain('拍摄时间');
    expect(document.body.textContent).toContain('创建时间');
    expect(mocks.updatePhoto).not.toHaveBeenCalled();
  });

  it('批量上传部分失败仍展示成功照片并标明失败文件', async () => {
    const photos: PhotoDto[] = [];
    mocks.listPhotos.mockImplementation(async () => ({ photos }));
    const image = { key: 'key', url: 'https://cdn/1.jpg' };
    mocks.upload
      .mockResolvedValueOnce({ original: image, large: image, thumb: image, mediaType: 'image' })
      .mockRejectedValueOnce(new Error('上传失败'));
    mocks.addPhoto.mockImplementation(async () => {
      const p = photo(1);
      photos.push(p);
      return p;
    });
    await render(<AlbumDetailPage />, '/1');
    const input = document.querySelector<HTMLInputElement>('input[type="file"]')!;
    Object.defineProperty(input, 'files', {
      value: [
        new File(['image'], 'first.png', { type: 'image/png' }),
        new File(['image'], 'second.png', { type: 'image/png' }),
      ],
    });
    await act(() => input.dispatchEvent(new Event('change', { bubbles: true })));
    expect(document.body.textContent).toContain('「second.png」上传失败');
    expect(document.querySelector('img')!.alt).toBe('照片 1');
    expect(mocks.addPhoto.mock.calls[0][1]).not.toHaveProperty('taken_at');
  });
});
