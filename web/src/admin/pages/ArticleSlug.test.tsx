// @vitest-environment jsdom
import { act } from 'react';
import type { ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PostDto, PostInput, PostPatch, TagDto } from '../api/client';
import { readMetadata } from '../../lib/markdown-metadata';
import { ArticleEditPage } from './ArticleEdit';

const mocks = vi.hoisted(() => ({
  getPost: vi.fn(),
  createPost: vi.fn(),
  updatePost: vi.fn(),
  publishPost: vi.fn(),
  unpublishPost: vi.fn(),
  triggerBuild: vi.fn(),
  previewSlug: vi.fn(),
  listCategories: vi.fn(),
  listTags: vi.fn(),
  getSettings: vi.fn(),
  createTag: vi.fn(),
}));
vi.mock('../api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../api/client')>();
  return { ...actual, adminApi: { ...actual.adminApi, ...mocks } };
});
vi.mock('../components/MarkdownEditor', () => ({
  MarkdownEditor: ({ value, metadataEditor }: { value: string; metadataEditor: ReactNode }) => (
    <div data-editor>
      {metadataEditor}
      <div data-content>{readMetadata(value).body}</div>
    </div>
  ),
}));

const post: PostDto = {
  revision: 1,
  id: 9,
  title: 'Existing draft',
  slug: 'original',
  content_md: '正文',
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
let storedPost: PostDto;
function loadPost(value: PostDto) {
  storedPost = { ...value };
  mocks.getPost.mockImplementation(async () => ({ ...storedPost }));
}
function createPost(input: PostInput, canonical = 'original') {
  storedPost = {
    ...post,
    ...input,
    slug: canonical,
    tags: [],
    published_at: input.status === 'published' ? '2026-10-01T00:00:00Z' : null,
  };
  return { ...storedPost };
}
function updatePost(_id: number, input: PostPatch) {
  const tags = input.tags?.map((id) => ({ id, name: '新标签', slug: 'new-tag' })) ?? storedPost.tags;
  storedPost = { ...storedPost, ...input, status: storedPost.status, slug: input.slug ?? storedPost.slug, tags };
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
  mocks.updatePost.mockImplementation(async (id: number, input: PostPatch) => updatePost(id, input));
  mocks.publishPost.mockImplementation(async () => {
    storedPost = {
      ...storedPost,
      status: 'published',
      published_at: storedPost.published_at ?? '2026-10-01T00:00:00Z',
    };
    return { ...storedPost };
  });
  mocks.unpublishPost.mockImplementation(async () => {
    storedPost = { ...storedPost, status: 'draft' };
    return { ...storedPost };
  });
  mocks.triggerBuild.mockResolvedValue({ ok: true });
  mocks.previewSlug.mockResolvedValue({ slug: 'zhong-wen-biao-ti' });
  mocks.listCategories.mockResolvedValue({ categories: [] });
  mocks.listTags.mockResolvedValue({ tags: [] });
  mocks.getSettings.mockResolvedValue({ comments_default: '0' });
});
afterEach(async () => {
  await act(() => root.unmount());
  vi.useRealTimers();
  vi.restoreAllMocks();
});

async function render(path = '/articles/new') {
  const router = createMemoryRouter(
    [
      { path: '/articles/new', element: <ArticleEditPage /> },
      { path: '/articles/:id', element: <ArticleEditPage /> },
      { path: '/articles', element: <p>文章列表</p> },
    ],
    { initialEntries: [path] },
  );
  await act(() => root.render(<RouterProvider router={router} />));
  await act(() => document.querySelector<HTMLButtonElement>('[aria-label="打开文章设置"]')!.click());
  return router;
}
function slugInput() {
  return document.querySelector<HTMLInputElement>('aside [placeholder="my-first-post"]')!;
}
async function change(selector: string, value: string) {
  const input = document.querySelector<HTMLInputElement>(`aside ${selector}`)!;
  await act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
async function title(value: string) {
  await change('[placeholder="文章标题"]', value);
}
async function slug(value: string) {
  await change('[placeholder="my-first-post"]', value);
}
function button(label: string) {
  return [...document.querySelectorAll('button')].find(
    (item) => (item.getAttribute('aria-label') ?? item.textContent) === label,
  );
}
async function click(label: string) {
  await act(() => button(label)!.click());
}
async function previewCalls(count: number) {
  await act(async () => {
    await vi.waitFor(() => expect(mocks.previewSlug).toHaveBeenCalledTimes(count), { timeout: 1500, interval: 20 });
  });
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

describe('文章 slug 生成与异步竞态', () => {
  it('英文标题立即生成预览，不调用拼音接口', async () => {
    await render();
    await title('Hello Rust 2026');
    expect(slugInput().value).toBe('hello-rust-2026');
    expect(mocks.previewSlug).not.toHaveBeenCalled();
    const generate = button('自动生成')!;
    expect(generate.getAttribute('aria-label')).toBe('自动生成');
    expect(generate.title).toBe('自动生成');
    expect(generate.textContent).toBe('');
    expect(generate.querySelector('svg')).not.toBeNull();
    expect(
      [...document.querySelectorAll<HTMLLabelElement>('aside label')].find((label) => label.control === slugInput())
        ?.textContent,
    ).toContain('slug');
  });

  it('中文标题经后端预览转成拼音，预览完成不清除未保存状态', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const preview = deferred<{ slug: string }>();
    mocks.previewSlug.mockReturnValueOnce(preview.promise);
    await render();
    await title('中文标题');
    await act(() => vi.advanceTimersByTimeAsync(249));
    expect(slugInput().value).toBe('');
    expect(mocks.previewSlug).not.toHaveBeenCalled();
    await act(() => vi.advanceTimersByTimeAsync(1));
    expect(mocks.previewSlug).toHaveBeenCalledExactlyOnceWith('中文标题');
    expect(slugInput().value).toBe('');
    await act(() => preview.resolve({ slug: 'zhong-wen-biao-ti' }));
    expect(slugInput().value).toBe('zhong-wen-biao-ti');
    expect(document.body.textContent).toContain('未保存');
  });

  it('旧标题的请求迟到不会覆盖新标题的预览', async () => {
    const first = deferred<{ slug: string }>();
    const second = deferred<{ slug: string }>();
    mocks.previewSlug.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    await render();
    await title('旧标题');
    await previewCalls(1);
    await title('新标题');
    await previewCalls(2);
    await act(() => first.resolve({ slug: 'jiu-biao-ti' }));
    expect(slugInput().value).toBe('');
    await act(() => second.resolve({ slug: 'xin-biao-ti' }));
    expect(slugInput().value).toBe('xin-biao-ti');
  });

  it('手动链接覆盖自动预览，点击自动生成后恢复标题拼音', async () => {
    const pending = deferred<{ slug: string }>();
    mocks.previewSlug.mockReturnValueOnce(pending.promise);
    await render();
    await title('中文标题');
    await previewCalls(1);
    await slug('custom-path');
    await act(() => pending.resolve({ slug: 'old-preview' }));
    expect(slugInput().value).toBe('custom-path');
    await title('新的中文标题');
    expect(slugInput().value).toBe('custom-path');
    await click('自动生成');
    await previewCalls(2);
    expect(mocks.previewSlug).toHaveBeenLastCalledWith('新的中文标题');
    expect(slugInput().value).toBe('zhong-wen-biao-ti');
  });

  it('手填中文在失焦时转换，转换迟到不覆盖后续手动修改', async () => {
    mocks.previewSlug.mockResolvedValueOnce({ slug: 'wo-de-lu-jing' });
    await render();
    await title('English title');
    await slug('我的路径');
    await act(() => slugInput().dispatchEvent(new FocusEvent('focusout', { bubbles: true })));
    expect(mocks.previewSlug).toHaveBeenCalledWith('我的路径');
    expect(slugInput().value).toBe('wo-de-lu-jing');
    const pending = deferred<{ slug: string }>();
    mocks.previewSlug.mockReturnValueOnce(pending.promise);
    await slug('新的路径');
    await act(() => slugInput().dispatchEvent(new FocusEvent('focusout', { bubbles: true })));
    await slug('manual-after-blur');
    await act(() => pending.resolve({ slug: 'xin-de-lu-jing' }));
    expect(slugInput().value).toBe('manual-after-blur');
  });

  it('保存后的实际冲突后缀不会被迟到预览覆盖，发布期间链接已锁定', async () => {
    const preview = deferred<{ slug: string }>();
    const publication = deferred<{ ok: boolean }>();
    const published: PostDto = {
      ...post,
      title: '中文标题',
      slug: 'zhong-wen-biao-ti-2',
      status: 'published',
      published_at: '2026-10-01T00:00:00Z',
    };
    mocks.previewSlug.mockReturnValueOnce(preview.promise);
    mocks.createPost.mockImplementation(async (input: PostInput) => createPost(input, published.slug));
    loadPost(published);
    mocks.triggerBuild.mockReturnValueOnce(publication.promise);
    await render();
    await title('中文标题');
    await previewCalls(1);
    await click('发布');
    expect(mocks.createPost.mock.calls[0][0].slug).toBeUndefined();
    expect(slugInput().value).toBe('zhong-wen-biao-ti-2');
    expect(slugInput().readOnly).toBe(true);
    expect(mocks.updatePost).toHaveBeenCalledExactlyOnceWith(
      9,
      expect.objectContaining({ content_md: expect.any(String) }),
      expect.any(Number),
    );
    expect(readMetadata(mocks.updatePost.mock.calls[0][1].content_md).metadata?.slug).toBe('zhong-wen-biao-ti-2');
    await act(() => preview.resolve({ slug: 'zhong-wen-biao-ti' }));
    expect(slugInput().value).toBe('zhong-wen-biao-ti-2');
    await act(() => publication.resolve({ ok: true }));
  });

  it('预览失败仍可点击自动生成重试', async () => {
    mocks.previewSlug.mockRejectedValueOnce(new Error('temporary failure'));
    await render();
    await title('中文标题');
    await previewCalls(1);
    expect(document.body.textContent).toContain('拼音预览暂时不可用');
    await click('自动生成');
    await previewCalls(2);
    expect(slugInput().value).toBe('zhong-wen-biao-ti');
    expect(document.body.textContent).not.toContain('拼音预览暂时不可用');
  });

  it('已有草稿点击自动生成后立即保存，传标题给后端而非旧 slug', async () => {
    const draft = { ...post, title: '中文标题' };
    loadPost(draft);
    mocks.updatePost.mockImplementation(async (id: number, input: PostPatch) =>
      updatePost(id, { ...input, slug: 'zhong-wen-biao-ti' }),
    );
    await render('/articles/9');
    expect(slugInput().value).toBe('original');
    await click('自动生成');
    await click('保存草稿');
    expect(mocks.updatePost).toHaveBeenCalledWith(9, expect.objectContaining({ slug: '中文标题' }), expect.any(Number));
    expect(slugInput().value).toBe('zhong-wen-biao-ti');
  });

  it('存在发布时间的草稿仍固定链接，修改标题和保存不会重新生成', async () => {
    const previous = { ...post, title: '中文标题', published_at: '2026-10-01T00:00:00Z' };
    loadPost(previous);
    await render('/articles/9');
    expect(slugInput().readOnly).toBe(true);
    expect(button('自动生成')).toBeUndefined();
    await title('新的中文标题');
    expect(slugInput().value).toBe('original');
    await click('保存草稿');
    expect(mocks.updatePost).toHaveBeenCalledWith(
      9,
      expect.objectContaining({ slug: 'original', title: '新的中文标题' }),
      expect.any(Number),
    );
    expect(mocks.previewSlug).not.toHaveBeenCalled();
  });
});

describe('标签初始加载与创建竞态', () => {
  it('旧列表迟到时保留已创建并选中的标签，仍可取消选择', async () => {
    const initial = deferred<{ tags: TagDto[] }>();
    mocks.listTags.mockReturnValueOnce(initial.promise);
    mocks.createTag.mockResolvedValue({ id: 41, name: '新标签', slug: 'xin-biao-qian' });
    await render('/articles/9');
    await change('[aria-label="新标签名称"]', '新标签');
    await click('创建并选中');
    expect(button('新标签')?.getAttribute('aria-pressed')).toBe('true');
    await act(() => initial.resolve({ tags: [] }));
    expect(button('新标签')?.getAttribute('aria-pressed')).toBe('true');
    await click('新标签');
    expect(button('新标签')?.getAttribute('aria-pressed')).toBe('false');
    await click('保存草稿');
    expect(mocks.updatePost).toHaveBeenCalledWith(9, expect.objectContaining({ tags: [] }), expect.any(Number));
  });
});
