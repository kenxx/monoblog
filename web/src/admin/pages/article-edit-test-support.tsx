import { act } from 'react';
import type { ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, beforeEach, vi } from 'vitest';
import { ApiError, type PostDto, type PostInput, type PostPatch } from '../api/client';
import { readMetadata } from '../../lib/markdown-metadata';
import { ArticleEditPage } from './ArticleEdit';

const mocks = vi.hoisted(() => ({
  getPost: vi.fn(),
  createPost: vi.fn(),
  updatePost: vi.fn(),
  publishPost: vi.fn(),
  unpublishPost: vi.fn(),
  deletePost: vi.fn(),
  triggerBuild: vi.fn(),
  changeContent: null as ((value: string) => void) | null,
  uploadCover: vi.fn(),
  createTag: vi.fn(),
  previewSlug: vi.fn(),
}));
export { mocks };

vi.mock('../api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../api/client')>();
  return {
    ...actual,
    adminApi: {
      ...actual.adminApi,
      ...mocks,
      listCategories: async () => ({ categories: [] }),
      listTags: async () => ({ tags: [] }),
      getSettings: async () => ({ comments_default: '1' }),
    },
  };
});
vi.mock('../components/MarkdownEditor', () => ({
  MarkdownEditor: ({
    value,
    onChange,
    metadataEditor,
  }: {
    value: string;
    onChange: (value: string) => void;
    metadataEditor: ReactNode;
  }) => {
    mocks.changeContent = onChange;
    return (
      <div data-editor>
        {metadataEditor}
        <div data-content>{readMetadata(value).body}</div>
      </div>
    );
  },
}));
vi.mock('../lib/upload', () => ({ uploadPostImage: mocks.uploadCover }));

export const post: PostDto = {
  revision: 1,
  id: 9,
  title: '原文',
  slug: 'original',
  content_md: '正文',
  summary: '',
  category_id: null,
  status: 'draft',
  is_page: false,
  nav_order: 0,
  comments_enabled: true,
  published_at: null,
  created_at: '2026-10-01T00:00:00Z',
  updated_at: '2026-10-01T00:00:00Z',
  tags: [],
};
let storedPost: PostDto;
export function loadPost(value: PostDto) {
  storedPost = { ...value };
  mocks.getPost.mockImplementation(async () => ({ ...storedPost }));
}
export function createPost(input: PostInput, canonical = 'original') {
  storedPost = {
    ...post,
    ...input,
    slug: canonical,
    tags: [],
    published_at: input.status === 'published' ? '2026-10-01T00:00:00Z' : null,
  };
  return { ...storedPost };
}
function updatePost(_id: number, input: PostPatch, revision: number) {
  if (revision !== storedPost.revision) throw new ApiError(412, 'revision mismatch');
  const tags = input.tags?.map((id) => ({ id, name: '新标签', slug: 'new-tag' })) ?? storedPost.tags;
  storedPost = {
    ...storedPost,
    ...input,
    revision: storedPost.revision + 1,
    status: storedPost.status,
    slug: input.slug ?? storedPost.slug,
    tags,
  };
  return { ...storedPost };
}
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById('root')!);
  vi.resetAllMocks();
  loadPost(post);
  mocks.createPost.mockImplementation(async (input: PostInput) => createPost(input));
  mocks.updatePost.mockImplementation(async (id: number, input: PostPatch, revision: number) =>
    updatePost(id, input, revision),
  );
  mocks.publishPost.mockImplementation(async () => {
    storedPost = {
      ...storedPost,
      revision: storedPost.revision + 1,
      status: 'published',
      published_at: storedPost.published_at ?? '2026-10-01T00:00:00Z',
    };
    return { ...storedPost };
  });
  mocks.unpublishPost.mockImplementation(async () => {
    storedPost = { ...storedPost, revision: storedPost.revision + 1, status: 'draft' };
    return { ...storedPost };
  });
  mocks.deletePost.mockResolvedValue(undefined);
  mocks.triggerBuild.mockResolvedValue({ ok: true, pages: 10, warnings: 0 });
  mocks.createTag.mockResolvedValue({ id: 23, name: '新标签', slug: 'new-tag' });
  mocks.previewSlug.mockResolvedValue({ slug: 'zhong-wen-biao-ti' });
});
afterEach(async () => {
  await act(() => root.unmount());
  vi.restoreAllMocks();
});

export async function render(path = '/articles/9', showSettings = true) {
  const router = createMemoryRouter(
    [
      { path: '/articles/new', element: <ArticleEditPage /> },
      { path: '/articles/:id', element: <ArticleEditPage /> },
      { path: '/articles', element: <p>文章列表</p> },
    ],
    { initialEntries: [path] },
  );
  await act(() => root.render(<RouterProvider router={router} />));
  if (showSettings) await act(() => document.querySelector<HTMLButtonElement>('[aria-label="打开文章设置"]')!.click());
  return router;
}
export async function click(label: string) {
  const button = Array.from(document.querySelectorAll('button')).find((b) => b.textContent === label)!;
  await act(() => button.click());
}
export async function title(value: string) {
  const input = document.querySelector<HTMLInputElement>('aside [placeholder="文章标题"]')!;
  await act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
export async function tagName(value: string) {
  const input = document.querySelector<HTMLInputElement>('[aria-label="新标签名称"]')!;
  await act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
