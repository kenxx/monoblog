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
  getPost: vi.fn(), createPost: vi.fn(), updatePost: vi.fn(), publishPost: vi.fn(), unpublishPost: vi.fn(),
  deletePost: vi.fn(), triggerBuild: vi.fn(),
  changeContent: null as ((value: string) => void) | null,
  uploadCover: vi.fn(),
  createTag: vi.fn(), previewSlug: vi.fn(),
}));
vi.mock('../api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../api/client')>();
  return { ...actual, adminApi: {
    ...actual.adminApi, ...mocks,
    listCategories: async () => ({ categories: [] }), listTags: async () => ({ tags: [] }),
    getSettings: async () => ({ comments_default: '1' }),
  } };
});
vi.mock('../components/MarkdownEditor', () => ({
  MarkdownEditor: ({ value, onChange, metadataEditor }: { value: string; onChange: (value: string) => void; metadataEditor: ReactNode }) => {
    mocks.changeContent = onChange;
    return <div data-editor>{metadataEditor}<div data-content>{readMetadata(value).body}</div></div>;
  },
}));
vi.mock('../lib/upload', () => ({ uploadPostImage: mocks.uploadCover }));

const post: PostDto = {
  id: 9, title: '原文', slug: 'original', content_md: '正文', summary: '', category_id: null,
  status: 'draft', is_page: false, nav_order: 0, comments_enabled: true, published_at: null,
  created_at: '2026-10-01T00:00:00Z', updated_at: '2026-10-01T00:00:00Z', tags: [],
};
let storedPost: PostDto;
function loadPost(value: PostDto) {
  storedPost = { ...value };
  mocks.getPost.mockImplementation(async () => ({ ...storedPost }));
}
function createPost(input: PostInput, canonical = 'original') {
  storedPost = { ...post, ...input, slug: canonical, tags: [],
    published_at: input.status === 'published' ? '2026-10-01T00:00:00Z' : null };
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
    storedPost = { ...storedPost, status: 'published', published_at: storedPost.published_at ?? '2026-10-01T00:00:00Z' };
    return { ...storedPost };
  });
  mocks.unpublishPost.mockImplementation(async () => { storedPost = { ...storedPost, status: 'draft' }; return { ...storedPost }; });
  mocks.deletePost.mockResolvedValue(undefined);
  mocks.triggerBuild.mockResolvedValue({ ok: true, pages: 10, warnings: 0 });
  mocks.createTag.mockResolvedValue({ id: 23, name: '新标签', slug: 'new-tag' });
  mocks.previewSlug.mockResolvedValue({ slug: 'zhong-wen-biao-ti' });
});
afterEach(async () => { await act(() => root.unmount()); vi.restoreAllMocks(); });

async function render(path = '/articles/9', showSettings = true) {
  const router = createMemoryRouter([
    { path: '/articles/new', element: <ArticleEditPage /> },
    { path: '/articles/:id', element: <ArticleEditPage /> },
    { path: '/articles', element: <p>文章列表</p> },
  ], { initialEntries: [path] });
  await act(() => root.render(<RouterProvider router={router} />));
  if (showSettings) await act(() => document.querySelector<HTMLButtonElement>('[aria-label="打开文章设置"]')!.click());
  return router;
}
async function click(label: string) {
  const button = Array.from(document.querySelectorAll('button')).find((b) => b.textContent === label)!;
  await act(() => button.click());
}
async function title(value: string) {
  const input = document.querySelector<HTMLInputElement>('aside [placeholder="文章标题"]')!;
  await act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
async function tagName(value: string) {
  const input = document.querySelector<HTMLInputElement>('[aria-label="新标签名称"]')!;
  await act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

describe('文章编辑', () => {
  it('文章设置默认收起，浮动按钮打开抽屉，关闭再打开仍保留修改', async () => {
    await render('/articles/9', false);
    const trigger = document.querySelector<HTMLButtonElement>('[aria-label="打开文章设置"]')!;
    const drawer = document.getElementById(trigger.getAttribute('aria-controls')!)!;
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(drawer.closest('[hidden]')).not.toBeNull();
    expect(document.body.style.overflow).not.toBe('hidden');
    await act(() => { trigger.focus(); trigger.click(); });
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    expect(drawer.closest('[hidden]')).toBeNull();
    expect(document.body.style.overflow).toBe('hidden');
    await title('抽屉中编辑');
    await act(() => drawer.querySelector<HTMLButtonElement>('[aria-label="关闭弹窗"]')!.click());
    expect(document.activeElement).toBe(trigger);
    await act(() => trigger.click());
    expect(document.querySelector<HTMLInputElement>('aside [placeholder="文章标题"]')!.value).toBe('抽屉中编辑');
    await click('保存草稿');
    expect(mocks.updatePost).toHaveBeenCalledWith(9, expect.objectContaining({ title: '抽屉中编辑' }));
  });

  it('编辑页当场创建标签后自动选中，保存文章携带新标签ID', async () => {
    await render();
    await tagName(' 新标签 ');
    await click('创建并选中');
    expect(mocks.createTag).toHaveBeenCalledExactlyOnceWith({ name: '新标签' });
    const tag = Array.from(document.querySelectorAll('button')).find((button) => button.textContent === '新标签')!;
    expect(tag.getAttribute('aria-pressed')).toBe('true');
    expect(document.body.textContent).toContain('未保存');
    expect(document.querySelector<HTMLInputElement>('[aria-label="新标签名称"]')!.value).toBe('');
    await click('保存草稿');
    expect(mocks.updatePost).toHaveBeenCalledWith(9, expect.objectContaining({ tags: [23] }));
    expect(readMetadata(mocks.updatePost.mock.calls[0][1].content_md).body).toBe('正文');
    expect(mocks.triggerBuild).not.toHaveBeenCalled();
  });

  it('创建标签期间顶栏保存发布和封面上传均禁用，失败后保留名称并恢复操作可重试', async () => {
    let fail!: (error: Error) => void;
    mocks.createTag.mockImplementationOnce(() => new Promise<TagDto>((_resolve, reject) => { fail = reject; }));
    await render();
    await tagName('新标签');
    await click('创建并选中');
    const save = Array.from(document.querySelectorAll('button')).find((button) => button.textContent === '保存草稿')!;
    const publish = Array.from(document.querySelectorAll('button')).find((button) => button.textContent === '发布')!;
    const upload = Array.from(document.querySelectorAll('button')).find((button) => button.textContent === '上传封面')!;
    expect(save.disabled).toBe(true);
    expect(publish.disabled).toBe(true);
    expect(upload.disabled).toBe(true);
    const cover = document.querySelector<HTMLInputElement>('aside [aria-label="选择文章封面图片"]')!;
    expect(cover.disabled).toBe(true);
    Object.defineProperty(cover, 'files', { configurable: true,
      value: [new File(['image'], 'cover.png', { type: 'image/png' })] });
    await act(() => { save.click(); publish.click(); cover.dispatchEvent(new Event('change', { bubbles: true })); });
    expect(mocks.updatePost).not.toHaveBeenCalled();
    expect(mocks.publishPost).not.toHaveBeenCalled();
    expect(mocks.uploadCover).not.toHaveBeenCalled();
    await act(() => fail(new Error('标签暂时无法创建')));
    expect(document.body.textContent).toContain('标签暂时无法创建');
    expect(document.querySelector<HTMLInputElement>('[aria-label="新标签名称"]')!.value).toBe('新标签');
    expect(save.disabled).toBe(false);
    expect(publish.disabled).toBe(false);
    expect(upload.disabled).toBe(false);
    expect(cover.disabled).toBe(false);
    expect(document.body.textContent).not.toContain('未保存');
    await click('创建并选中');
    expect(mocks.createTag).toHaveBeenCalledTimes(2);
    expect(document.querySelector('[role="alert"]')).toBeNull();
    await click('发布');
    expect(mocks.updatePost).toHaveBeenCalledWith(9, expect.objectContaining({ tags: [23] }));
    expect(mocks.triggerBuild).toHaveBeenCalledTimes(1);
  });

  it('元数据面板封面位于正文之前，侧栏封面与它共享同一个值', async () => {
    await render();
    const cover = document.querySelector('section[aria-label="文章封面"]')!;
    const content = document.querySelector('[data-content]')!;
    expect(cover.closest('aside')).toBeNull();
    expect(document.querySelector('[data-editor]')!.contains(cover)).toBe(true);
    expect(cover.compareDocumentPosition(content) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(cover.querySelector('h2')!.textContent).toBe('文章封面');
    expect(document.querySelector('aside section[aria-label="文章封面"]')).not.toBeNull();
    const addresses = [...document.querySelectorAll<HTMLInputElement>('[placeholder="图片地址，或在下方上传"]')];
    await act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(addresses[1], '/uploads/media/shared.png');
      addresses[1].dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(addresses.map((address) => address.value)).toEqual(['/uploads/media/shared.png', '/uploads/media/shared.png']);
  });

  it('读取已有封面，移除后保存显式 null，不改变正文', async () => {
    loadPost({ ...post, cover_url: '/uploads/media/cover.png' });
    await render();
    expect(document.querySelector<HTMLInputElement>('[placeholder="图片地址，或在下方上传"]')!.value)
      .toBe('/uploads/media/cover.png');
    await click('移除封面');
    await click('保存草稿');
    expect(mocks.updatePost.mock.calls[0][1]).toMatchObject({ cover_url: null });
    expect(readMetadata(mocks.updatePost.mock.calls[0][1].content_md).body).toBe('正文');
  });

  it('封面上传时收起抽屉仍能完成，发布随上传状态恢复并携带新封面', async () => {
    let finish!: (value: { url: string; key: string }) => void;
    mocks.uploadCover.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    await render();
    const file = new File(['image'], 'cover.png', { type: 'image/png' });
    const input = document.querySelector<HTMLInputElement>('aside input[type="file"]')!;
    Object.defineProperty(input, 'files', { configurable: true, value: [file] });
    await act(() => input.dispatchEvent(new Event('change', { bubbles: true })));
    const publish = Array.from(document.querySelectorAll('button')).find((button) => button.textContent === '发布')!;
    expect(publish.disabled).toBe(true);
    expect(mocks.uploadCover).toHaveBeenCalledWith(file);
    await act(() => document.querySelector<HTMLButtonElement>('[aria-label="关闭弹窗"]')!.click());
    expect(document.querySelector('aside')!.closest('[hidden]')).not.toBeNull();
    await act(() => finish({ url: '/uploads/media/new-cover.png', key: 'media/new-cover.png' }));
    expect(publish.disabled).toBe(false);
    expect(document.body.textContent).toContain('未保存');
    await click('发布');
    expect(mocks.updatePost.mock.calls[0][1]).toMatchObject({ cover_url: '/uploads/media/new-cover.png' });
    expect(readMetadata(mocks.updatePost.mock.calls[0][1].content_md).body).toBe('正文');
    expect(mocks.triggerBuild).toHaveBeenCalledTimes(1);
  });

  it('封面上传失败保留原封面，重新开放保存并显示错误', async () => {
    loadPost({ ...post, cover_url: '/uploads/media/old.png' });
    mocks.uploadCover.mockRejectedValueOnce(new Error('文件上传失败'));
    await render();
    const input = document.querySelector<HTMLInputElement>('aside input[type="file"]')!;
    Object.defineProperty(input, 'files', { configurable: true,
      value: [new File(['image'], 'cover.png', { type: 'image/png' })] });
    await act(() => input.dispatchEvent(new Event('change', { bubbles: true })));
    expect(document.body.textContent).toContain('文件上传失败');
    expect(document.querySelector<HTMLInputElement>('[placeholder="图片地址，或在下方上传"]')!.value)
      .toBe('/uploads/media/old.png');
    expect(Array.from(document.querySelectorAll('button')).find((button) => button.textContent === '发布')!.disabled).toBe(false);
  });

  it('从旧文章切换到新建时重置内容与保存 ID', async () => {
    const router = await render();
    expect(document.querySelector<HTMLInputElement>('[placeholder="文章标题"]')!.value).toBe('原文');
    await act(() => router.navigate('/articles/new'));
    expect(document.querySelector<HTMLInputElement>('[placeholder="文章标题"]')!.value).toBe('');
    await title('新文');
    await click('保存草稿');
    expect(mocks.createPost).toHaveBeenCalledTimes(1);
    expect(mocks.createPost.mock.calls[0][0].slug).toBeUndefined();
    expect(mocks.createPost.mock.calls[0][0].comments_enabled).toBe(true);
    expect(mocks.updatePost).toHaveBeenCalledExactlyOnceWith(9, expect.objectContaining({ content_md: expect.any(String) }));
    expect(readMetadata(mocks.updatePost.mock.calls[0][1].content_md).metadata?.slug).toBe('original');
    expect(mocks.triggerBuild).not.toHaveBeenCalled();
    expect(router.state.location.pathname).toBe('/articles/9');
  });

  it('已发布文章保存草稿时明确撤回，发布历史保留后 slug 只读', async () => {
    const published = { ...post, status: 'published' as const, published_at: '2026-10-01T00:00:00Z' };
    loadPost(published);
    mocks.unpublishPost.mockResolvedValue({ ...published, status: 'draft' });
    await render();
    expect(document.querySelector<HTMLInputElement>('[placeholder="my-first-post"]')!.readOnly).toBe(true);
    await click('保存并撤回为草稿');
    expect(mocks.unpublishPost).toHaveBeenCalledWith(9);
    expect(mocks.triggerBuild).toHaveBeenCalledTimes(1);
    expect(document.body.textContent).toContain('已从网站撤回');
    expect(document.body.textContent).toContain('草稿');
    expect(document.querySelector<HTMLInputElement>('[placeholder="my-first-post"]')!.readOnly).toBe(true);
  });

  it('图片上传在保存期间完成时仍保留未保存标记', async () => {
    let finish!: (value: PostDto) => void;
    mocks.updatePost.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    await render();
    await title('修改标题');
    await click('保存草稿');
    await act(() => mocks.changeContent!('新增图片'));
    await act(() => finish({ ...post, title: '修改标题' }));
    expect(document.body.textContent).toContain('未保存');
    expect(document.querySelector('[data-content]')!.textContent).toBe('新增图片');
  });

  it('发布状态请求完成前保持保存按钮禁用', async () => {
    let finish!: (value: PostDto) => void;
    mocks.publishPost.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    await render();
    await click('发布');
    expect(Array.from(document.querySelectorAll('button')).find((b) => b.textContent === '发布中…')!.disabled).toBe(true);
    await act(() => finish({ ...post, status: 'published', published_at: '2026-10-01T00:00:00Z' }));
    expect(document.body.textContent).toContain('已发布');
    expect(Array.from(document.querySelectorAll('button')).find((b) => b.textContent === '发布')!.disabled).toBe(false);
    expect(mocks.triggerBuild).toHaveBeenCalledTimes(1);
    expect(document.body.textContent).toContain('已发布到网站');
  });

  it('现有已发布内容保存后立即上线，网站请求完成前保持按钮禁用', async () => {
    const published = { ...post, status: 'published' as const, published_at: '2026-10-01T00:00:00Z' };
    loadPost(published);
    let finish!: (result: { ok: boolean }) => void;
    mocks.triggerBuild.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    await render();
    expect(document.body.textContent).not.toContain('已发布到网站');
    await title('新的已发布标题');
    await click('发布');
    expect(mocks.updatePost).toHaveBeenCalledTimes(1);
    expect(mocks.publishPost).not.toHaveBeenCalled();
    expect(mocks.triggerBuild).toHaveBeenCalledTimes(1);
    expect(Array.from(document.querySelectorAll('button')).filter((b) => ['发布中…', '保存中…', '删除'].includes(b.textContent ?? '')).every((b) => b.disabled)).toBe(true);
    expect(document.body.textContent).not.toContain('已发布到网站');
    await act(() => finish({ ok: true }));
    expect(document.body.textContent).toContain('已发布到网站');
  });

  it.each(['failed-result', 'network-error'])('新建文章网站发布失败后保留原编辑页，可重试且不重复创建：%s', async (failure) => {
    const published = { ...post, title: '新文', status: 'published' as const, published_at: '2026-10-01T00:00:00Z' };
    mocks.createPost.mockImplementation(async (input: PostInput) => createPost(input, published.slug));
    loadPost(published);
    if (failure === 'failed-result') mocks.triggerBuild.mockResolvedValueOnce({ ok: false, log: 'server internals' });
    else mocks.triggerBuild.mockRejectedValueOnce(new Error('network details'));
    const router = await render('/articles/new');
    await title('新文');
    await click('发布');
    expect(router.state.location.pathname).toBe('/articles/new');
    expect(mocks.createPost).toHaveBeenCalledTimes(1);
    expect(document.body.textContent).toContain('内容已保存，网站发布失败，请重试');
    expect(document.body.textContent).not.toContain('已发布到网站');
    expect(document.body.textContent).not.toMatch(/server internals|network details/);
    const updatesBeforeRetry = mocks.updatePost.mock.calls.length;
    const statusCallsBeforeRetry = mocks.publishPost.mock.calls.length;
    await click('重试网站发布');
    expect(mocks.createPost).toHaveBeenCalledTimes(1);
    expect(mocks.updatePost).toHaveBeenCalledTimes(updatesBeforeRetry);
    expect(mocks.publishPost).toHaveBeenCalledTimes(statusCallsBeforeRetry);
    expect(mocks.triggerBuild).toHaveBeenCalledTimes(2);
    expect(router.state.location.pathname).toBe('/articles/9');
    expect(document.body.textContent).toContain('已发布到网站');
  });

  it('发布失败后再次点发布使用已有ID保存新修改', async () => {
    const published = { ...post, status: 'published' as const, published_at: '2026-10-01T00:00:00Z' };
    mocks.createPost.mockImplementation(async (input: PostInput) => createPost(input, published.slug));
    loadPost(published);
    mocks.triggerBuild.mockResolvedValueOnce({ ok: false });
    await render('/articles/new');
    await title('初稿');
    await click('发布');
    await title('重试前修改');
    await click('发布');
    expect(mocks.createPost).toHaveBeenCalledTimes(1);
    expect(mocks.updatePost).toHaveBeenCalledWith(9, expect.objectContaining({ title: '重试前修改' }));
    expect(mocks.triggerBuild).toHaveBeenCalledTimes(2);
  });

  it('导航页发布也一次点击保存并上线', async () => {
    const page = { ...post, is_page: true };
    loadPost(page);
    await render();
    await click('发布');
    expect(mocks.updatePost).toHaveBeenCalledWith(9, expect.objectContaining({ is_page: true }));
    expect(mocks.triggerBuild).toHaveBeenCalledTimes(1);
    expect(document.body.textContent).toContain('已发布到网站');
  });

  it('网站发布期间图片上传完成时保留未保存标记并区分上线版本', async () => {
    let finish!: (result: { ok: boolean }) => void;
    mocks.triggerBuild.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    await render();
    await click('发布');
    await act(() => mocks.changeContent!('发布时新增图片'));
    await act(() => finish({ ok: true }));
    expect(document.body.textContent).toContain('未保存');
    expect(document.querySelector('[data-content]')!.textContent).toBe('发布时新增图片');
    expect(document.body.textContent).toContain('保存的版本已发布到网站，还有未保存的修改');
  });

  it('同一轮连续点击发布只保存一次，等待网站上线时不会重入', async () => {
    let finish!: (result: { ok: boolean }) => void;
    mocks.triggerBuild.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    await render();
    const publish = Array.from(document.querySelectorAll('button')).find((b) => b.textContent === '发布')!;
    await act(() => { publish.click(); publish.click(); });
    expect(mocks.updatePost).toHaveBeenCalledTimes(1);
    expect(mocks.publishPost).toHaveBeenCalledTimes(1);
    expect(mocks.triggerBuild).toHaveBeenCalledTimes(1);
    await act(() => finish({ ok: true }));
  });

  it('撤回失败后可以直接重试网站更新，无需再次撤回数据库内容', async () => {
    const published = { ...post, status: 'published' as const, published_at: '2026-10-01T00:00:00Z' };
    loadPost(published);
    mocks.triggerBuild.mockResolvedValueOnce({ ok: false });
    await render();
    await click('保存并撤回为草稿');
    expect(document.body.textContent).toContain('网站发布失败');
    await click('重试网站发布');
    expect(mocks.unpublishPost).toHaveBeenCalledTimes(1);
    expect(mocks.triggerBuild).toHaveBeenCalledTimes(2);
    expect(document.body.textContent).toContain('已从网站撤回');
  });

  it('已发布文章删除后等待网站更新，失败可重试且不会重复删除', async () => {
    loadPost({ ...post, status: 'published', published_at: '2026-10-01T00:00:00Z' });
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    mocks.triggerBuild.mockResolvedValueOnce({ ok: false });
    const router = await render();
    await click('删除');
    expect(mocks.deletePost).toHaveBeenCalledWith(9);
    expect(router.state.location.pathname).toBe('/articles/9');
    expect(document.body.textContent).toContain('内容已删除，网站更新失败，请重试');
    expect(document.querySelector('fieldset')!.disabled).toBe(true);
    await click('重试网站发布');
    expect(mocks.deletePost).toHaveBeenCalledTimes(1);
    expect(mocks.triggerBuild).toHaveBeenCalledTimes(2);
    expect(router.state.location.pathname).toBe('/articles');
  });

  it('删除未发布的草稿不触发网站更新', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    const router = await render();
    await click('删除');
    expect(mocks.deletePost).toHaveBeenCalledTimes(1);
    expect(mocks.triggerBuild).not.toHaveBeenCalled();
    expect(router.state.location.pathname).toBe('/articles');
  });

  it('内容删除后尚未完成的图片上传不会重新标记编辑器或阻止离开', async () => {
    loadPost({ ...post, status: 'published', published_at: '2026-10-01T00:00:00Z' });
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
    let finish!: (result: { ok: boolean }) => void;
    mocks.triggerBuild.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    const router = await render();
    await click('删除');
    await act(() => mocks.changeContent!('删除期间上传完成'));
    expect(document.body.textContent).not.toContain('未保存');
    expect(document.querySelector('[data-content]')!.textContent).toBe('正文');
    await act(() => finish({ ok: true }));
    expect(router.state.location.pathname).toBe('/articles');
    expect(confirm).toHaveBeenCalledTimes(1);
  });
});
