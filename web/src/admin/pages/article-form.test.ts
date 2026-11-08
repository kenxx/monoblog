import { describe, expect, it } from 'vitest';
import { readMetadata, writeMetadata } from '../../lib/markdown-metadata';
import { categoryForMetadata, metadataForForm, syncArticleMetadata, updateArticleForm } from '../lib/article-form';
import type { ArticleForm } from '../lib/article-form';

const categories = [
  { id: 1, name: '随笔', slug: 'notes', description: '', sort_order: 0 },
  { id: 2, name: '技术', slug: 'tech', description: '', sort_order: 1 },
];
const tags = [
  { id: 3, name: 'Rust', slug: 'rust' },
  { id: 4, name: '随手记', slug: 'notes' },
];
const options = { slugTouched: true, slugLocked: false };
function form(patch: Partial<ArticleForm> = {}): ArticleForm {
  return {
    title: 'Original',
    slug: 'original',
    summary: '原摘要',
    coverUrl: '/old.png',
    categoryId: '1',
    tagIds: [3],
    commentsEnabled: true,
    isPage: false,
    navOrder: 0,
    content: writeMetadata('正文  \n\n```yaml\nfield: keep\n```\n', {
      title: 'Original',
      slug: 'original',
      summary: '原摘要',
      cover: '/old.png',
      category: '#notes',
      tags: ['Rust'],
      custom: { retain: 'yes' },
    }),
    ...patch,
  };
}

describe('文章表单与 metadata 双向转换', () => {
  it('外部控件只改变对应元信息，保留未知字段与完整正文', () => {
    const before = form();
    const after = updateArticleForm(
      before,
      { title: 'Changed', summary: '两行\n摘要', coverUrl: '/new.png' },
      categories,
      tags,
      options,
    );
    expect(readMetadata(after.content)).toMatchObject({
      body: readMetadata(before.content).body,
      metadata: {
        title: 'Changed',
        slug: 'original',
        summary: '两行\n摘要',
        cover: '/new.png',
        category: '#notes',
        tags: ['Rust'],
        custom: { retain: 'yes' },
      },
    });
    expect(after.categoryId).toBe('1');
    expect(after.tagIds).toEqual([3]);
  });

  it('源码编辑反向同步标题、摘要、封面、分类与已存在标签', () => {
    const before = form();
    const content = writeMetadata(before.content, {
      title: 'Source title',
      summary: 'source summary',
      slug: 'source-path',
      cover: '/source.png',
      category: '#tech',
      tags: ['随手记', '待创建'],
    });
    const after = updateArticleForm(before, { content }, categories, tags, options);
    expect(after).toMatchObject({
      title: 'Source title',
      slug: 'source-path',
      summary: 'source summary',
      coverUrl: '/source.png',
      categoryId: '2',
      tagIds: [4],
      content,
    });
    expect(readMetadata(after.content).metadata?.tags).toEqual(['随手记', '待创建']);
  });

  it('分类支持名称与 #slug，侧栏选择规范成 #slug', () => {
    expect(categoryForMetadata('随笔', categories)?.id).toBe(1);
    expect(categoryForMetadata('#tech', categories)?.id).toBe(2);
    expect(categoryForMetadata('#missing', categories)).toBeUndefined();
    const after = updateArticleForm(form(), { categoryId: '2' }, categories, tags, options);
    expect(readMetadata(after.content).metadata?.category).toBe('#tech');
  });

  it('标签选择保留待创建的名称，同时可取消已存在标签', () => {
    const before = form({ content: writeMetadata(form().content, { tags: ['Rust', '待创建'] }) });
    const after = updateArticleForm(before, { tagIds: [4] }, categories, tags, options);
    expect(after.tagIds).toEqual([4]);
    expect(readMetadata(after.content).metadata?.tags).toEqual(['随手记', '待创建']);
  });

  it('ASCII 标题自动更新 slug，未提供字段保持原值', () => {
    const before = form();
    const after = updateArticleForm(before, { title: 'New English Title' }, categories, tags, {
      slugTouched: false,
      slugLocked: false,
    });
    expect(after.slug).toBe('new-english-title');
    expect(readMetadata(after.content).metadata?.slug).toBe('new-english-title');
    const source = writeMetadata(before.content, { title: 'Source English Title' });
    const changed = updateArticleForm(before, { content: source }, categories, tags, {
      slugTouched: false,
      slugLocked: false,
    });
    expect(changed.slug).toBe('source-english-title');
    expect(changed.summary).toBe(before.summary);
  });

  it('发布后源码不能改变 slug，原始修改保留以显示错误', () => {
    const before = form();
    const content = writeMetadata(before.content, { slug: 'forbidden', title: 'Changed' });
    const after = updateArticleForm(before, { content }, categories, tags, { slugTouched: true, slugLocked: true });
    expect(after.slug).toBe('original');
    expect(after.title).toBe('Changed');
    expect(after.content).toBe(content);
    expect(readMetadata(after.content).metadata?.slug).toBe('forbidden');
  });

  it('非法 YAML 不覆盖已知字段或原文，同步时明确报错', () => {
    const before = form();
    const content = '<metadata>\ntitle: first\ntitle: second\n</metadata>\n正文原样';
    const after = updateArticleForm(before, { content }, categories, tags, options);
    expect(after).toEqual({ ...before, content });
    expect(() => syncArticleMetadata(after, categories, tags)).toThrow('YAML');
  });

  it('同步真实 IDs 到元信息，带逗号的标签仍无损', () => {
    const commaTags = [...tags, { id: 5, name: 'one, two', slug: 'one-two' }];
    const current = form({ categoryId: '2', tagIds: [5, 3] });
    expect(metadataForForm(current, categories, commaTags)).toMatchObject({
      category: '#tech',
      tags: ['one, two', 'Rust'],
    });
    expect(readMetadata(syncArticleMetadata(current, categories, commaTags))).toMatchObject({
      body: readMetadata(current.content).body,
      metadata: { category: '#tech', tags: ['one, two', 'Rust'], custom: { retain: 'yes' } },
    });
  });
});
