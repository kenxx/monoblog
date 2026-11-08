import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../api/client';
import { writeMetadata } from '../../lib/markdown-metadata';
import type { ArticleForm } from '../lib/article-form';
import { resolveArticleTaxonomy } from '../lib/article-taxonomy';

const mocks = vi.hoisted(() => ({
  listCategories: vi.fn(),
  createCategory: vi.fn(),
  listTags: vi.fn(),
  createTag: vi.fn(),
}));
vi.mock('../api/client', async (original) => {
  const actual = await original<typeof import('../api/client')>();
  return { ...actual, adminApi: { ...actual.adminApi, ...mocks } };
});
const category = { id: 7, name: '随笔', slug: 'notes', description: '', sort_order: 0 };
const rust = { id: 9, name: 'Rust', slug: 'rust' };
function form(metadata: Record<string, unknown>): ArticleForm {
  return {
    title: 'Title',
    slug: 'title',
    summary: '',
    coverUrl: '',
    categoryId: '',
    tagIds: [],
    commentsEnabled: false,
    isPage: false,
    navOrder: 0,
    content: writeMetadata('正文', metadata),
  };
}
beforeEach(() => {
  vi.resetAllMocks();
  mocks.listCategories.mockResolvedValue({ categories: [] });
  mocks.listTags.mockResolvedValue({ tags: [] });
});

describe('metadata 分类与标签解析', () => {
  it('已存在的 #slug 或分类名称直接转 IDs，不请求和创建', async () => {
    for (const reference of ['#notes', '随笔']) {
      const result = await resolveArticleTaxonomy(
        form({ category: reference, tags: 'Rust, Rust' }),
        [category],
        [rust],
      );
      expect(result.form).toMatchObject({ categoryId: '7', tagIds: [9] });
    }
    expect(mocks.listCategories).not.toHaveBeenCalled();
    expect(mocks.createCategory).not.toHaveBeenCalled();
    expect(mocks.listTags).not.toHaveBeenCalled();
    expect(mocks.createTag).not.toHaveBeenCalled();
  });

  it('先刷新列表再创建分类/标签，按 metadata 顺序返回真实 IDs', async () => {
    const newCategory = { ...category, id: 11, name: '新分类', slug: 'xin-fen-lei' };
    const newTag = { id: 12, name: '新标签', slug: 'xin-biao-qian' };
    mocks.createCategory.mockResolvedValue(newCategory);
    mocks.createTag.mockResolvedValue(newTag);
    const original = form({ category: '新分类', tags: ['新标签', 'Rust', '新标签'], custom: 'keep' });
    const result = await resolveArticleTaxonomy(original, [], [rust]);
    expect(result.form).toMatchObject({ categoryId: '11', tagIds: [12, 9], content: original.content });
    expect(result.categories).toEqual([newCategory]);
    expect(result.tags).toEqual([rust, newTag]);
    expect(mocks.listCategories).toHaveBeenCalledOnce();
    expect(mocks.listTags).toHaveBeenCalledOnce();
    expect(mocks.createCategory).toHaveBeenCalledExactlyOnceWith({ name: '新分类' });
    expect(mocks.createTag).toHaveBeenCalledExactlyOnceWith({ name: '新标签' });
  });

  it('刷新能找到别人刚创建的分类或标签时直接复用', async () => {
    mocks.listCategories.mockResolvedValue({ categories: [category] });
    mocks.listTags.mockResolvedValue({ tags: [rust] });
    const result = await resolveArticleTaxonomy(form({ category: '#notes', tags: ['Rust'] }), [], []);
    expect(result.form).toMatchObject({ categoryId: '7', tagIds: [9] });
    expect(mocks.createCategory).not.toHaveBeenCalled();
    expect(mocks.createTag).not.toHaveBeenCalled();
  });

  it('不存在的 #slug 明确报错，不能错误创建名为 #slug 的分类', async () => {
    await expect(resolveArticleTaxonomy(form({ category: '#missing', tags: [] }), [], [])).rejects.toThrow('不存在');
    expect(mocks.createCategory).not.toHaveBeenCalled();
    expect(mocks.createTag).not.toHaveBeenCalled();
  });

  it('创建竞争的 409 重新查找并复用，不重试创建', async () => {
    mocks.listCategories.mockResolvedValueOnce({ categories: [] }).mockResolvedValueOnce({ categories: [category] });
    mocks.listTags.mockResolvedValueOnce({ tags: [] }).mockResolvedValueOnce({ tags: [rust] });
    mocks.createCategory.mockRejectedValue(new ApiError(409, 'Conflict'));
    mocks.createTag.mockRejectedValue(new ApiError(409, 'Conflict'));
    const result = await resolveArticleTaxonomy(form({ category: '随笔', tags: ['Rust'] }), [], []);
    expect(result.form).toMatchObject({ categoryId: '7', tagIds: [9] });
    expect(mocks.createCategory).toHaveBeenCalledOnce();
    expect(mocks.createTag).toHaveBeenCalledOnce();
  });

  it('非法 YAML 在任何网络写入之前失败，输入表单不变', async () => {
    const original = form({ title: 'safe' });
    original.content = '<metadata>\ntags: one\ntags: two\n</metadata>\nbody';
    const before = structuredClone(original);
    await expect(resolveArticleTaxonomy(original, [], [])).rejects.toThrow('YAML');
    expect(original).toEqual(before);
    expect(mocks.listCategories).not.toHaveBeenCalled();
    expect(mocks.listTags).not.toHaveBeenCalled();
    expect(mocks.createCategory).not.toHaveBeenCalled();
    expect(mocks.createTag).not.toHaveBeenCalled();
  });

  it('非竞争错误保持原错误，未创建文章也不改源码', async () => {
    const failure = new ApiError(503, 'temporarily unavailable');
    mocks.createTag.mockRejectedValue(failure);
    const original = form({ tags: ['New'] });
    await expect(resolveArticleTaxonomy(original, [], [])).rejects.toBe(failure);
    expect(original.tagIds).toEqual([]);
    expect(mocks.createTag).toHaveBeenCalledOnce();
  });
});
