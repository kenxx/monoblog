// @vitest-environment jsdom
import { act, StrictMode } from 'react';
import type { ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AlbumsPage } from './Albums';
import { CategoryPanel } from './content/CategoryPanel';
import { TagPanel } from './content/TagPanel';
import { NavPagePanel } from './content/NavPagePanel';

const mocks = vi.hoisted(() => ({
  listCategories: vi.fn(),
  createCategory: vi.fn(),
  updateCategory: vi.fn(),
  deleteCategory: vi.fn(),
  listTags: vi.fn(),
  createTag: vi.fn(),
  updateTag: vi.fn(),
  deleteTag: vi.fn(),
  listAlbums: vi.fn(),
  createAlbum: vi.fn(),
  deleteAlbum: vi.fn(),
  getArticleGallery: vi.fn(),
  listPages: vi.fn(),
  reorderPages: vi.fn(),
  updatePost: vi.fn(),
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
  mocks.getArticleGallery.mockResolvedValue({ name: '文章相册', description: '', enabled: false, posts: [] });
});
afterEach(async () => {
  await act(() => root.unmount());
  vi.restoreAllMocks();
});
async function render(element: ReactNode) {
  const router = createMemoryRouter([{ path: '/', element }]);
  await act(() => root.render(<RouterProvider router={router} />));
}
function deferred<T>() {
  let resolve!: (value: T) => void, reject!: (error: unknown) => void;
  return {
    promise: new Promise<T>((done, fail) => {
      resolve = done;
      reject = fail;
    }),
    resolve: (value: T) => resolve(value),
    reject: (error: unknown) => reject(error),
  };
}
function button(text: string, scope: ParentNode = document) {
  return [...scope.querySelectorAll<HTMLButtonElement>('button')].find((node) => node.textContent === text)!;
}
async function click(text: string, scope: ParentNode = document) {
  await act(() => button(text, scope).click());
}
async function input(selector: string, value: string) {
  const element = document.querySelector<HTMLInputElement>(selector)!;
  await act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(element, value);
    element.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
function item(id: number, name: string) {
  return { id, name, slug: `item-${id}`, sort_order: id, description: '', photo_count: 0, cover_url: null };
}
function rows() {
  return [...document.querySelectorAll('li')].map((row) => row.textContent).join('\n');
}
const collections = [
  {
    label: '分类',
    element: <CategoryPanel />,
    list: 'listCategories',
    create: 'createCategory',
    key: 'categories',
    placeholder: '如：技术',
  },
  { label: '标签', element: <TagPanel />, list: 'listTags', create: 'createTag', key: 'tags', placeholder: '如：随笔' },
  {
    label: '相册',
    element: <AlbumsPage />,
    list: 'listAlbums',
    create: 'createAlbum',
    key: 'albums',
    placeholder: '如：2026 旅行',
  },
] as const;

describe('collection request and edit sessions', () => {
  it.each(collections)(
    '$label迟到的初始响应不会覆盖创建后的列表或错误反馈',
    async ({ element, label, list, create, key, placeholder }) => {
      const initial = deferred<Record<string, unknown[]>>();
      mocks[list]
        .mockReturnValueOnce(initial.promise)
        .mockResolvedValueOnce({ [key]: [item(1, 'Original'), item(2, 'Added')] });
      mocks[create].mockResolvedValue(item(2, 'Added'));
      await render(element);
      await click(`新建${label}`);
      await input(`[placeholder="${placeholder}"]`, 'Added');
      await click(`创建${label}`);
      expect(rows()).toContain('Added');
      await act(() => initial.resolve({ [key]: [item(1, 'Original')] }));
      expect(rows()).toContain('Added');
      expect(mocks[create]).toHaveBeenCalledTimes(1);
    },
  );

  it('StrictMode的旧失败响应不会盖过更新的成功列表', async () => {
    const first = deferred<unknown>();
    mocks.listCategories.mockReturnValueOnce(first.promise).mockResolvedValueOnce({ categories: [item(2, 'Current')] });
    await act(() =>
      root.render(
        <StrictMode>
          <CategoryPanel />
        </StrictMode>,
      ),
    );
    await act(() => first.reject(new Error('Old failure')));
    expect(rows()).toContain('Current');
    expect(document.body.textContent).not.toContain('Old failure');
  });

  it.each([
    ['分类', <CategoryPanel />, 'listCategories', 'updateCategory', 'categories'],
    ['标签', <TagPanel />, 'listTags', 'updateTag', 'tags'],
  ] as const)(
    '%s改名等待时不能重复提交、取消或切换编辑，失败保留输入再重试',
    async (label, element, list, update, key) => {
      const pending = deferred<unknown>();
      const items = [item(1, 'First'), item(2, 'Second')];
      mocks[list].mockImplementation(async () => ({ [key]: items.map((value) => ({ ...value })) }));
      mocks[update]
        .mockReturnValueOnce(pending.promise)
        .mockImplementationOnce(async (id: number, patch: { name: string }) => {
          Object.assign(
            items.find((value) => value.id === id)!,
            patch,
          );
        });
      await render(element);
      await click('改名');
      await input(`[aria-label="${label}新名称"]`, 'Changed');
      const submit = button('确定');
      await act(() => {
        submit.click();
        submit.click();
      });
      expect(mocks[update]).toHaveBeenCalledTimes(1);
      expect(button('取消').disabled).toBe(true);
      expect(button('改名').disabled).toBe(true);
      await act(() => {
        button('取消').click();
        button('改名').click();
      });
      expect(document.querySelector<HTMLInputElement>(`[aria-label="${label}新名称"]`)!.value).toBe('Changed');
      await act(() => pending.reject(new Error('Rename failed')));
      expect(document.body.textContent).toContain('Rename failed');
      expect(document.querySelector<HTMLInputElement>(`[aria-label="${label}新名称"]`)!.value).toBe('Changed');
      await click('确定');
      expect(rows()).toContain('Changed');
      const second = [...document.querySelectorAll('li')].find((row) => row.textContent?.includes('Second'))!;
      await click('改名', second);
      await input(`[aria-label="${label}新名称"]`, 'Second draft');
      expect(document.querySelector<HTMLInputElement>(`[aria-label="${label}新名称"]`)!.value).toBe('Second draft');
      expect(mocks[update]).toHaveBeenCalledTimes(2);
    },
  );

  it.each([
    ['分类', <CategoryPanel />, 'listCategories', 'deleteCategory', 'categories'],
    ['标签', <TagPanel />, 'listTags', 'deleteTag', 'tags'],
    ['相册', <AlbumsPage />, 'listAlbums', 'deleteAlbum', 'albums'],
  ] as const)('%s删除等待时阻止同轮重复提交，完成刷新后移除条目', async (_label, element, list, remove, key) => {
    const pending = deferred<unknown>();
    mocks[list].mockResolvedValueOnce({ [key]: [item(1, 'Delete me')] }).mockResolvedValueOnce({ [key]: [] });
    mocks[remove].mockReturnValueOnce(pending.promise);
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    await render(element);
    const submit = button('删除');
    await act(() => {
      submit.click();
      submit.click();
    });
    expect(mocks[remove]).toHaveBeenCalledTimes(1);
    expect(window.confirm).toHaveBeenCalledTimes(1);
    expect(submit.disabled).toBe(true);
    await act(() => pending.resolve({ ok: true }));
    expect(rows()).not.toContain('Delete me');
  });

  it('导航全量顺序只提交一次，失败不乐观改动列表，重试使用当前全量顺序', async () => {
    const pages = [1, 2, 3].map((id) => ({ id, title: `Page ${id}`, slug: `page-${id}`, nav_order: 0 }));
    const pending = deferred<unknown>();
    mocks.listPages.mockImplementation(async () => ({ pages: pages.map((page) => ({ ...page })) }));
    mocks.reorderPages.mockReturnValueOnce(pending.promise).mockImplementationOnce(async (ids: number[]) => ({
      pages: ids.map((id, nav_order) => ({ ...pages.find((page) => page.id === id)!, nav_order })),
    }));
    await render(<NavPagePanel />);
    const submit = button('下移');
    await act(() => {
      submit.click();
      submit.click();
    });
    expect(mocks.reorderPages).toHaveBeenCalledExactlyOnceWith([2, 1, 3]);
    expect(mocks.updatePost).not.toHaveBeenCalled();
    await act(() => pending.reject(new Error('Order rejected; reload')));
    expect([...document.querySelectorAll('li a')].map((link) => link.textContent)).toEqual([
      'Page 1',
      'Page 2',
      'Page 3',
    ]);
    expect(document.body.textContent).toContain('Order rejected; reload');
    await click('下移');
    expect(mocks.reorderPages).toHaveBeenLastCalledWith([2, 1, 3]);
    expect([...document.querySelectorAll('li a')].map((link) => link.textContent)).toEqual([
      'Page 2',
      'Page 1',
      'Page 3',
    ]);
  });
});
