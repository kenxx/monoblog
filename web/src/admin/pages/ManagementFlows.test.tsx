// @vitest-environment jsdom
import { act } from 'react';
import type { ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PostDto } from '../api/client';
import { AlbumsPage } from './Albums';
import { CommentsPage } from './Comments';
import { ContentPage } from './Content';

const mocks = vi.hoisted(() => ({
  listAlbums: vi.fn(),
  createAlbum: vi.fn(),
  updateAlbum: vi.fn(),
  deleteAlbum: vi.fn(),
  getArticleGallery: vi.fn(),
  listComments: vi.fn(),
  batchComments: vi.fn(),
  approveComment: vi.fn(),
  rejectComment: vi.fn(),
  spamComment: vi.fn(),
  listCategories: vi.fn(),
  createCategory: vi.fn(),
  updateCategory: vi.fn(),
  deleteCategory: vi.fn(),
  listTags: vi.fn(),
  createTag: vi.fn(),
  updateTag: vi.fn(),
  deleteTag: vi.fn(),
  mergeTags: vi.fn(),
  listPages: vi.fn(),
  updatePost: vi.fn(),
  reorderPages: vi.fn(),
}));
vi.mock('../api/client', async (original) => {
  const actual = await original<typeof import('../api/client')>();
  return { ...actual, adminApi: { ...actual.adminApi, ...mocks } };
});

let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById('root')!);
  for (const mock of Object.values(mocks)) mock.mockReset();
  mocks.listCategories.mockResolvedValue({
    categories: [
      { id: 1, name: '技术笔记', slug: 'technical', sort_order: 0 },
      { id: 2, name: '旅行记录', slug: 'travel', sort_order: 1 },
    ],
  });
  mocks.listTags.mockResolvedValue({
    tags: [
      { id: 1, name: '摄影', slug: 'photo' },
      { id: 2, name: '写作', slug: 'writing' },
    ],
  });
  mocks.listAlbums.mockResolvedValue({
    albums: [
      { id: 1, name: '城市漫步', slug: 'city', photo_count: 3, cover_url: null },
      { id: 2, name: '周末山野', slug: 'mountains', photo_count: 2, cover_url: null },
    ],
  });
  mocks.getArticleGallery.mockResolvedValue({
    name: '文章相册',
    description: '自动收集已发布文章的封面与正文图片，点击图片可阅读原文。',
    enabled: false,
    posts: [],
  });
  mocks.listComments.mockResolvedValue({
    comments: [
      {
        id: 1,
        author_name: '小林',
        post_title: '技术笔记',
        content: '准备试试新的写作流程',
        status: 'pending',
        created_at: '2026-10-01',
      },
      {
        id: 2,
        author_name: '阿青',
        post_title: '旅行记录',
        content: '山野照片很好看',
        status: 'pending',
        created_at: '2026-10-02',
      },
      {
        id: 3,
        author_name: '小石',
        post_title: '旅行记录',
        content: '周末也想去山野',
        status: 'pending',
        created_at: '2026-10-03',
      },
    ],
  });
  mocks.batchComments.mockResolvedValue({ ok: true });
});
afterEach(async () => {
  await act(() => root.unmount());
  vi.restoreAllMocks();
});

async function render(element: ReactNode) {
  const router = createMemoryRouter([{ path: '/', element }]);
  await act(() => root.render(<RouterProvider router={router} />));
}
async function click(text: string, scope: ParentNode = document) {
  const button = [...scope.querySelectorAll<HTMLButtonElement>('button')].find((node) => node.textContent === text)!;
  await act(() => button.click());
}
async function search(label: string, value: string) {
  const input = document.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)!;
  await act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
function rows() {
  return [...document.querySelectorAll('li')].map((item) => item.textContent).join('\n');
}
function albumNames() {
  return [...document.querySelectorAll('a[href^="/albums/"]')]
    .filter((link) => !link.closest('[hidden]'))
    .map((link) => link.textContent)
    .filter(Boolean)
    .join('\n');
}
function checkbox(label: string) {
  return [...document.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')].find(
    (input) => input.getAttribute('aria-label') === label || input.closest('label')?.textContent === label,
  )!;
}
const mutations = [
  'createAlbum',
  'updateAlbum',
  'deleteAlbum',
  'createCategory',
  'updateCategory',
  'deleteCategory',
  'createTag',
  'updateTag',
  'deleteTag',
  'mergeTags',
  'updatePost',
  'reorderPages',
  'batchComments',
  'approveComment',
  'rejectComment',
  'spamComment',
] as const;
function unchanged() {
  for (const method of mutations) expect(mocks[method], method).not.toHaveBeenCalled();
}

describe('management searches and filtered actions', () => {
  it('album search is local, matches links and clearing restores every album', async () => {
    await render(<AlbumsPage />);
    await search('搜索相册', 'MOUNTAINS');
    expect(albumNames()).toContain('周末山野');
    expect(albumNames()).not.toContain('城市漫步');
    await search('搜索相册', '不存在');
    expect(albumNames()).toBe('');
    await search('搜索相册', '');
    expect(albumNames()).toContain('城市漫步');
    expect(albumNames()).toContain('周末山野');
    expect(mocks.listAlbums).toHaveBeenCalledTimes(1);
    unchanged();
  });

  it.each([
    ['分类', '搜索分类', 'TRAVEL', '旅行记录', '技术笔记', 'listCategories'],
    ['标签', '搜索标签', 'WRITING', '写作', '摄影', 'listTags'],
  ] as const)(
    '%s search filters without saving, deleting or requesting another list',
    async (tab, label, query, match, other, method) => {
      await render(<ContentPage />);
      if (tab === '标签') await click('标签');
      await search(label, query);
      expect(rows()).toContain(match);
      expect(rows()).not.toContain(other);
      await search(label, '');
      expect(rows()).toContain(match);
      expect(rows()).toContain(other);
      expect(mocks[method]).toHaveBeenCalledTimes(1);
      unchanged();
    },
  );

  it('comment search never moderates or reloads, and filtered select-all batches visible comments only', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    await render(<CommentsPage />);
    await act(() => checkbox('选择 小林 的评论').click());
    await search('搜索评论', '山野');
    expect(rows()).toContain('阿青');
    expect(rows()).toContain('小石');
    expect(rows()).not.toContain('小林');
    expect(mocks.listComments).toHaveBeenCalledTimes(1);
    unchanged();
    await act(() => checkbox('全选').click());
    await click('批量操作（2）');
    expect(mocks.batchComments).toHaveBeenCalledTimes(1);
    expect(mocks.batchComments).toHaveBeenCalledWith([2, 3], 'approve');
    expect(mocks.approveComment).not.toHaveBeenCalled();
    expect(mocks.rejectComment).not.toHaveBeenCalled();
    expect(mocks.spamComment).not.toHaveBeenCalled();
  });

  it('moving a filtered navigation page uses its position among every page', async () => {
    const pages = [
      { id: 1, title: '关于我', slug: 'about', nav_order: 0, is_page: true },
      { id: 2, title: '项目', slug: 'projects', nav_order: 1, is_page: true },
      { id: 3, title: '友情链接', slug: 'links', nav_order: 2, is_page: true },
    ] as PostDto[];
    mocks.listPages.mockImplementation(async () => ({ pages: pages.map((page) => ({ ...page })) }));
    mocks.reorderPages.mockImplementation(async (ids: number[]) => {
      const ordered = ids.map((id, nav_order) => ({ ...pages.find((page) => page.id === id)!, nav_order }));
      pages.splice(0, pages.length, ...ordered);
      return { pages: ordered };
    });
    await render(<ContentPage />);
    await click('导航页');
    await search('搜索导航页', '项目');
    expect(document.querySelectorAll('li')).toHaveLength(1);
    expect(mocks.listPages).toHaveBeenCalledTimes(1);
    unchanged();
    await click('上移', document.querySelector('li')!);
    expect(mocks.reorderPages).toHaveBeenCalledExactlyOnceWith([2, 1, 3]);
    expect(mocks.updatePost).not.toHaveBeenCalled();
    expect(pages.find((page) => page.id === 3)!.nav_order).toBe(2);
    await search('搜索导航页', '');
    expect([...document.querySelectorAll('li a')].map((link) => link.textContent)).toEqual([
      '项目',
      '关于我',
      '友情链接',
    ]);
  });
});
