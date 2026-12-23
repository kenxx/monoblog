// @vitest-environment jsdom
import { act, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PostDto, PostPatch } from '../api/client';
import { readMetadata } from '../../lib/markdown-metadata';
import { ArticleEditPage } from './ArticleEdit';

const mocks = vi.hoisted(() => ({
  getPost: vi.fn(),
  updatePost: vi.fn(),
  listCategories: vi.fn(),
  listTags: vi.fn(),
  getSettings: vi.fn(),
  previewSlug: vi.fn(),
  triggerBuild: vi.fn(),
}));
const aiMocks = vi.hoisted(() => ({ getSettings: vi.fn(), generate: vi.fn() }));
vi.mock('../api/client', async (original) => {
  const module = await original<typeof import('../api/client')>();
  return { ...module, adminApi: { ...module.adminApi, ...mocks } };
});
vi.mock('../api/ai', () => ({ aiApi: aiMocks }));
vi.mock('../components/MarkdownEditor', () => ({
  MarkdownEditor: ({ metadataEditor }: { metadataEditor: ReactNode }) => <div>{metadataEditor}</div>,
}));
const post: PostDto = {
  revision: 1,
  id: 9,
  title: '中文文章',
  slug: 'original',
  content_md: '正文内容',
  summary: '',
  category_id: null,
  status: 'draft',
  is_page: false,
  nav_order: 0,
  comments_enabled: false,
  published_at: null,
  created_at: '2026-10-01T00:00:00Z',
  updated_at: '2026-10-01T00:00:00Z',
  tags: [],
};
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById('root')!);
  vi.resetAllMocks();
  mocks.getPost.mockResolvedValue(post);
  mocks.updatePost.mockImplementation(async (_id: number, input: PostPatch) => ({ ...post, ...input, tags: [] }));
  mocks.listCategories.mockResolvedValue({ categories: [] });
  mocks.listTags.mockResolvedValue({ tags: [] });
  mocks.getSettings.mockResolvedValue({ comments_default: '0' });
  mocks.previewSlug.mockResolvedValue({ slug: 'zhong-wen-wen-zhang' });
  aiMocks.getSettings.mockResolvedValue({ enabled: true, model: 'fixture-model' });
  aiMocks.generate.mockResolvedValue({ action: 'slug', text: 'writing-with-rust' });
});
afterEach(async () => {
  await act(() => root.unmount());
});
async function render(path = '/articles/9') {
  const router = createMemoryRouter([{ path: '/articles/:id', element: <ArticleEditPage /> }], {
    initialEntries: [path],
  });
  await act(() => root.render(<RouterProvider router={router} />));
  await act(() => document.querySelector<HTMLButtonElement>('[aria-label="打开文章设置"]')!.click());
}
function aiSlugButton() {
  return document.querySelector<HTMLButtonElement>('aside button[aria-label*="slug"][aria-haspopup="dialog"]');
}
async function click(text: string) {
  const button = [...document.querySelectorAll('button')].find((item) => item.textContent === text)!;
  await act(() => button.click());
}
async function applySlug() {
  await act(() => aiSlugButton()!.click());
  await click('生成建议');
  await click('应用到草稿');
}

describe('AI slug 与文章提交', () => {
  it('AI 链接作为手动链接提交，不被保存时的中文标题拼音规则替换', async () => {
    await render();
    await applySlug();
    expect(document.querySelector<HTMLInputElement>('aside [placeholder="my-first-post"]')!.value).toBe(
      'writing-with-rust',
    );
    await click('保存草稿');
    expect(mocks.updatePost).toHaveBeenCalledWith(
      9,
      expect.objectContaining({ slug: 'writing-with-rust', title: post.title }),
      expect.any(Number),
    );
    const saved = mocks.updatePost.mock.calls[0][1] as PostPatch;
    expect(readMetadata(saved.content_md!).metadata?.slug).toBe('writing-with-rust');
    expect(readMetadata(saved.content_md!).body.trim()).toBe(post.content_md);
    expect(mocks.previewSlug).not.toHaveBeenCalled();
    expect(mocks.triggerBuild).not.toHaveBeenCalled();
  });

  it('后端确定的唯一链接回写到输入和元信息', async () => {
    mocks.updatePost.mockImplementation(async (_id: number, input: PostPatch) => ({
      ...post,
      ...input,
      slug: 'writing-with-rust-2',
      tags: [],
    }));
    await render();
    await applySlug();
    await click('保存草稿');
    expect(document.querySelector<HTMLInputElement>('aside [placeholder="my-first-post"]')!.value).toBe(
      'writing-with-rust-2',
    );
    const source = mocks.updatePost.mock.calls.at(-1)![1] as PostPatch;
    expect(readMetadata(source.content_md!).metadata?.slug).toBe('writing-with-rust-2');
  });

  it('迟到的拼音预览不能覆盖已经应用的 AI 链接', async () => {
    let resolve!: (value: { slug: string }) => void;
    mocks.previewSlug.mockReturnValue(
      new Promise<{ slug: string }>((done) => {
        resolve = done;
      }),
    );
    await render('/articles/new');
    const title = document.querySelector<HTMLInputElement>('aside [placeholder="文章标题"]')!;
    await act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(title, '中文文章');
      title.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => {
      await vi.waitFor(() => expect(mocks.previewSlug).toHaveBeenCalledTimes(1));
    });
    await applySlug();
    await act(() => resolve({ slug: 'zhong-wen-wen-zhang' }));
    expect(document.querySelector<HTMLInputElement>('aside [placeholder="my-first-post"]')!.value).toBe(
      'writing-with-rust',
    );
  });

  it('发布过的草稿继续固定链接，隐藏 AI slug 生成按钮', async () => {
    mocks.getPost.mockResolvedValue({ ...post, published_at: '2026-10-01T00:00:00Z' });
    await render();
    expect(document.querySelector<HTMLInputElement>('aside [placeholder="my-first-post"]')!.readOnly).toBe(true);
    expect(aiSlugButton()).toBeNull();
    expect(aiMocks.generate).not.toHaveBeenCalled();
  });
});
