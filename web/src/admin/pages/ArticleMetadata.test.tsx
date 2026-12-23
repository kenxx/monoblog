// @vitest-environment jsdom
import { act } from 'react';
import type { ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CategoryDto, PostDto, PostInput, PostPatch, TagDto } from '../api/client';
import { readMetadata, writeMetadata } from '../../lib/markdown-metadata';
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
  createCategory: vi.fn(),
  listTags: vi.fn(),
  createTag: vi.fn(),
  getSettings: vi.fn(),
}));
vi.mock('../api/client', async (original) => {
  const actual = await original<typeof import('../api/client')>();
  return { ...actual, adminApi: { ...actual.adminApi, ...mocks } };
});
vi.mock('../components/MarkdownEditor', () => ({
  MarkdownEditor: ({
    value,
    onChange,
    disabled,
    metadataEditor,
  }: {
    value: string;
    onChange: (value: string) => void;
    disabled: boolean;
    metadataEditor: ReactNode;
  }) => (
    <div>
      {metadataEditor}
      <textarea
        aria-label="Source"
        value={value}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value)}
      />
    </div>
  ),
}));

const date = '2026-10-04T00:00:00Z';
const body = '\n正文  \n\n```text\n保留代码\n```\n';
const basePost: PostDto = {
  revision: 1,
  id: 31,
  title: 'Original',
  slug: 'original',
  summary: '',
  cover_url: null,
  content_md: body,
  category_id: null,
  tags: [],
  status: 'draft',
  published_at: null,
  created_at: date,
  updated_at: date,
  is_page: false,
  nav_order: 0,
  comments_enabled: false,
};
let stored: PostDto;
let categories: CategoryDto[];
let tags: TagDto[];
let canonicalSlug: string | undefined;
let root: ReturnType<typeof createRoot>;

function saveInput(input: PostInput | PostPatch, create = false): PostDto {
  stored = {
    ...stored,
    ...input,
    slug: create ? (canonicalSlug ?? input.slug ?? 'generated-slug') : (input.slug ?? stored.slug),
    status: create ? (input.status ?? 'draft') : stored.status,
    tags: input.tags?.map((id) => tags.find((tag) => tag.id === id)!).filter(Boolean) ?? stored.tags,
  };
  if (stored.status === 'published') stored.published_at ??= date;
  return structuredClone(stored);
}
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById('root')!);
  vi.resetAllMocks();
  stored = structuredClone(basePost);
  categories = [{ id: 7, name: '随笔', slug: 'notes', description: '', sort_order: 0 }];
  tags = [{ id: 9, name: 'Rust', slug: 'rust' }];
  canonicalSlug = undefined;
  mocks.getPost.mockImplementation(async () => structuredClone(stored));
  mocks.createPost.mockImplementation(async (input: PostInput) => saveInput(input, true));
  mocks.updatePost.mockImplementation(async (_id: number, input: PostPatch) => saveInput(input));
  mocks.publishPost.mockImplementation(async () => {
    stored.status = 'published';
    stored.published_at ??= date;
    return structuredClone(stored);
  });
  mocks.unpublishPost.mockImplementation(async () => {
    stored.status = 'draft';
    return structuredClone(stored);
  });
  mocks.triggerBuild.mockResolvedValue({ ok: true });
  mocks.previewSlug.mockImplementation(async (text: string) => ({
    slug: text === '我的链接' ? 'wo-de-lian-jie' : 'zhong-wen-biao-ti',
  }));
  mocks.listCategories.mockImplementation(async () => ({ categories: structuredClone(categories) }));
  mocks.listTags.mockImplementation(async () => ({ tags: structuredClone(tags) }));
  mocks.getSettings.mockResolvedValue({ comments_default: '0' });
  mocks.createCategory.mockImplementation(async ({ name }: { name: string }) => {
    const category = { id: 12, name, slug: 'new-category', description: '', sort_order: 0 };
    categories.push(category);
    return category;
  });
  mocks.createTag.mockImplementation(async ({ name }: { name: string }) => {
    const tag = { id: tags.length + 20, name, slug: `tag-${tags.length + 20}` };
    tags.push(tag);
    return tag;
  });
});
afterEach(async () => {
  await act(() => root.unmount());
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
function source() {
  return document.querySelector<HTMLTextAreaElement>('[aria-label="Source"]')!;
}
function slug() {
  return document.querySelector<HTMLInputElement>('[placeholder="my-first-post"]')!;
}
async function change(selector: string, value: string) {
  const input = document.querySelector<HTMLInputElement | HTMLTextAreaElement>(selector)!;
  const prototype = input instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  await act(() => {
    Object.getOwnPropertyDescriptor(prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
async function selectCategory(name: string) {
  await act(() => document.querySelector<HTMLButtonElement>('[role="combobox"]')!.click());
  const option = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find(
    (item) => item.textContent === name,
  )!;
  await act(() => option.click());
}
async function editSource(metadata: Record<string, unknown>) {
  await change(
    '[aria-label="Source"]',
    writeMetadata(body, {
      title: 'Source title',
      slug: 'source-path',
      summary: '摘要一\n摘要二',
      cover: '/uploads/source.png',
      custom: { preserve: ['a', 'b'] },
      ...metadata,
    }),
  );
}
async function click(label: string) {
  const button = [...document.querySelectorAll('button')].find((node) => node.textContent === label)!;
  expect(button).toBeTruthy();
  await act(() => button.click());
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

describe('文章 metadata 编辑与保存集成', () => {
  it('源码更新全部表单，两个信息入口编辑后未知字段与正文不变', async () => {
    await render();
    await editSource({ category: '#notes', tags: ['Rust'] });
    expect(
      [...document.querySelectorAll<HTMLInputElement>('[placeholder="文章标题"]')].map((node) => node.value),
    ).toEqual(['Source title', 'Source title']);
    expect(slug().value).toBe('source-path');
    expect(document.querySelector('[role="combobox"]')?.textContent).toContain('随笔');
    await change('aside [placeholder="文章标题"]', 'Form title');
    expect(
      [...document.querySelectorAll<HTMLInputElement>('[placeholder="文章标题"]')].map((node) => node.value),
    ).toEqual(['Form title', 'Form title']);
    await change('[placeholder="文章摘要，支持多行"]', '表单摘要\n第二行');
    await change('[placeholder="图片地址，或在下方上传"]', '/uploads/changed.png');
    await selectCategory('未分类');
    expect(readMetadata(source().value).metadata?.category).toBe('');
    await selectCategory('随笔');
    expect(readMetadata(source().value)).toMatchObject({
      body,
      metadata: {
        title: 'Form title',
        slug: 'source-path',
        summary: '表单摘要\n第二行',
        cover: '/uploads/changed.png',
        category: '#notes',
        tags: ['Rust'],
        custom: { preserve: ['a', 'b'] },
      },
    });
  });

  it('源码中的中文标题自动预览，中文 slug 失焦后规范并写回 metadata', async () => {
    await render();
    await change('[aria-label="Source"]', writeMetadata(body, { title: '中文标题', custom: 'keep' }));
    await act(async () => {
      await vi.waitFor(() => expect(mocks.previewSlug).toHaveBeenCalledWith('中文标题'), {
        timeout: 1500,
        interval: 20,
      });
    });
    expect(slug().value).toBe('zhong-wen-biao-ti');
    expect(mocks.previewSlug).toHaveBeenCalledWith('中文标题');
    expect(readMetadata(source().value).metadata?.slug).toBe('zhong-wen-biao-ti');
    await change('[aria-label="Source"]', writeMetadata(source().value, { title: 'English', slug: '我的链接' }));
    expect(slug().value).toBe('我的链接');
    await act(() => slug().dispatchEvent(new FocusEvent('focusout', { bubbles: true })));
    expect(mocks.previewSlug).toHaveBeenCalledWith('我的链接');
    expect(readMetadata(source().value)).toMatchObject({ body, metadata: { slug: 'wo-de-lian-jie', custom: 'keep' } });
  });

  it('发布过的文章拒绝原始 metadata 修改链接，并保留源文方便修正', async () => {
    stored = { ...stored, status: 'draft', published_at: date };
    await render('/articles/31');
    const changed = writeMetadata(source().value, { slug: 'forbidden', custom: 'kept' });
    await change('[aria-label="Source"]', changed);
    expect(slug().readOnly).toBe(true);
    expect(slug().value).toBe('original');
    await click('保存草稿');
    expect(document.body.textContent).toContain('metadata 中的 slug 必须保留现有链接');
    expect(source().value).toBe(changed);
    expect(mocks.updatePost).not.toHaveBeenCalled();
    expect(mocks.createPost).not.toHaveBeenCalled();
  });

  it('分类名称与待创建标签保存成真实 IDs 和规范源码', async () => {
    const router = await render();
    await editSource({ category: '新分类', tags: ['新标签', 'Rust'] });
    await click('保存草稿');
    expect(router.state.location.pathname).toBe('/articles/31');
    expect(mocks.createCategory).toHaveBeenCalledExactlyOnceWith({ name: '新分类' });
    expect(mocks.createTag).toHaveBeenCalledExactlyOnceWith({ name: '新标签' });
    expect(mocks.createPost).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ category_id: 12, tags: [21, 9] }),
    );
    expect(stored.category_id).toBe(12);
    expect(stored.tags?.map((tag) => tag.id)).toEqual([21, 9]);
    expect(readMetadata(stored.content_md)).toMatchObject({
      body,
      metadata: {
        category: '#new-category',
        tags: ['新标签', 'Rust'],
        custom: { preserve: ['a', 'b'] },
      },
    });
    expect(readMetadata(source().value).metadata?.category).toBe('#new-category');
  });

  it('#slug 选择已有分类并保存，不误创建新分类', async () => {
    await render();
    await editSource({ category: '#notes', tags: ['Rust'] });
    await click('保存草稿');
    expect(stored.category_id).toBe(7);
    expect(stored.tags?.map((tag) => tag.id)).toEqual([9]);
    expect(mocks.createCategory).not.toHaveBeenCalled();
    expect(mocks.createTag).not.toHaveBeenCalled();
    expect(readMetadata(stored.content_md).metadata?.category).toBe('#notes');
  });

  it('已有文章的分类列表迟到时按已存 ID 校准旧 metadata，不意外创建分类', async () => {
    const initial = deferred<{ categories: CategoryDto[] }>();
    mocks.listCategories.mockReturnValueOnce(initial.promise);
    stored.category_id = 7;
    stored.content_md = writeMetadata(body, { category: '旧分类名称', custom: 'keep' });
    await render('/articles/31');
    await act(() => initial.resolve({ categories }));
    expect(document.querySelector('[role="combobox"]')?.textContent).toContain('随笔');
    expect(readMetadata(source().value).metadata?.category).toBe('#notes');
    await click('保存草稿');
    expect(mocks.createCategory).not.toHaveBeenCalled();
    expect(stored.category_id).toBe(7);
    expect(readMetadata(stored.content_md)).toMatchObject({ body, metadata: { category: '#notes', custom: 'keep' } });
  });

  it('初始分类列表迟到时不覆盖用户已编辑的 pending 分类和正文', async () => {
    const initial = deferred<{ categories: CategoryDto[] }>();
    mocks.listCategories.mockReturnValueOnce(initial.promise);
    stored.category_id = 7;
    stored.content_md = writeMetadata(body, { category: '#notes', custom: 'keep' });
    await render('/articles/31');
    const edited = writeMetadata(source().value, { title: 'Edited', category: '主动新分类' });
    await change('[aria-label="Source"]', edited);
    await act(() => initial.resolve({ categories }));
    expect(source().value).toBe(edited);
    await click('保存草稿');
    expect(mocks.createCategory).toHaveBeenCalledExactlyOnceWith({ name: '主动新分类' });
    expect(stored.category_id).toBe(12);
    expect(readMetadata(stored.content_md)).toMatchObject({
      body,
      metadata: {
        category: '#new-category',
        title: 'Edited',
        custom: 'keep',
      },
    });
  });

  it('只改正文和标题后分类列表迟到，仅校准分类并保留最新内容', async () => {
    const initial = deferred<{ categories: CategoryDto[] }>();
    mocks.listCategories.mockReturnValueOnce(initial.promise);
    stored.category_id = 7;
    stored.content_md = writeMetadata(body, { category: '#notes', custom: 'original' });
    await render('/articles/31');
    const editedBody = `${body}\n最新正文\n`;
    const parsed = readMetadata(source().value);
    const edited = writeMetadata(parsed.prefix + editedBody, { title: 'Edited', custom: 'updated' });
    await change('[aria-label="Source"]', edited);
    await act(() => initial.resolve({ categories }));
    expect(document.querySelector('[role="combobox"]')?.textContent).toContain('随笔');
    expect(readMetadata(source().value)).toMatchObject({
      body: editedBody,
      metadata: {
        category: '#notes',
        title: 'Edited',
        custom: 'updated',
      },
    });
    await click('保存草稿');
    expect(mocks.createCategory).not.toHaveBeenCalled();
    expect(stored.category_id).toBe(7);
    expect(readMetadata(stored.content_md).body).toBe(editedBody);
  });

  it('非法 YAML 阻止保存和分类标签写入，修正前原文不会被丢弃', async () => {
    await render();
    const invalid = '<metadata>\ntitle: first\ntitle: second\ncategory: 新分类\ntags: 新标签\n</metadata>\n原始正文';
    await change('[aria-label="Source"]', invalid);
    await click('保存草稿');
    expect(source().value).toBe(invalid);
    expect(document.body.textContent).toContain('元信息 YAML 无效');
    expect(mocks.createPost).not.toHaveBeenCalled();
    expect(mocks.updatePost).not.toHaveBeenCalled();
    expect(mocks.createCategory).not.toHaveBeenCalled();
    expect(mocks.createTag).not.toHaveBeenCalled();
  });

  it('碰撞后的唯一 slug 用一次额外 PUT 写回源码，网站发布期间立即锁定', async () => {
    canonicalSlug = 'source-path-2';
    const publication = deferred<{ ok: boolean }>();
    mocks.triggerBuild.mockReturnValueOnce(publication.promise);
    await render();
    await editSource({ category: '#notes', tags: ['Rust'] });
    await click('发布');
    expect(mocks.createPost).toHaveBeenCalledOnce();
    expect(mocks.updatePost).toHaveBeenCalledExactlyOnceWith(
      31,
      { content_md: expect.any(String) },
      expect.any(Number),
    );
    expect(readMetadata(stored.content_md)).toMatchObject({
      body,
      metadata: { slug: 'source-path-2', custom: { preserve: ['a', 'b'] } },
    });
    expect(slug().value).toBe('source-path-2');
    expect(slug().readOnly).toBe(true);
    await act(() => publication.resolve({ ok: true }));
    expect(mocks.createPost).toHaveBeenCalledOnce();
  });

  it('canonical PUT 失败后重试更新已创建文章，保留发布锁且不重复 POST', async () => {
    canonicalSlug = 'source-path-2';
    mocks.updatePost.mockRejectedValueOnce(new Error('canonical PUT failed'));
    await render();
    await editSource({ category: '#notes', tags: ['Rust'] });
    await click('发布');
    expect(document.body.textContent).toContain('canonical PUT failed');
    expect(slug().value).toBe('source-path-2');
    expect(slug().readOnly).toBe(true);
    expect(readMetadata(source().value).metadata?.slug).toBe('source-path-2');
    expect(readMetadata(stored.content_md).metadata?.slug).toBe('source-path');
    expect(mocks.triggerBuild).not.toHaveBeenCalled();
    await click('发布');
    expect(mocks.createPost).toHaveBeenCalledOnce();
    expect(mocks.updatePost).toHaveBeenCalledTimes(2);
    expect(mocks.updatePost.mock.calls[1]).toEqual([
      31,
      expect.objectContaining({ slug: 'source-path-2', status: 'published' }),
      expect.any(Number),
    ]);
    expect(readMetadata(stored.content_md).metadata?.slug).toBe('source-path-2');
    expect(stored.published_at).toBe(date);
    expect(slug().readOnly).toBe(true);
    expect(mocks.triggerBuild).toHaveBeenCalledOnce();
  });
});
