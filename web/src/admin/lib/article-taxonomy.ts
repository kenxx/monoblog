import { ApiError, adminApi } from '../api/client';
import type { CategoryDto, TagDto } from '../api/client';
import { readMetadata } from '../../lib/markdown-metadata';
import { categoryForMetadata } from './article-form';
import type { ArticleForm } from './article-form';

/** Metadata may name a new category/tag; resolve it before saving so IDs and source agree. */
export async function resolveArticleTaxonomy(form: ArticleForm, categories: CategoryDto[], tags: TagDto[]) {
  const parsed = readMetadata(form.content);
  if (parsed.error) throw new Error(parsed.error);
  const metadata = parsed.metadata;
  const resolvedCategories = [...categories],
    resolvedTags = [...tags];
  let categoryId = form.categoryId;
  if (metadata?.category) {
    let category = categoryForMetadata(metadata.category, resolvedCategories);
    if (!category) {
      const refreshed = (await adminApi.listCategories()).categories;
      resolvedCategories.push(
        ...refreshed.filter((item) => !resolvedCategories.some((existing) => existing.id === item.id)),
      );
      category = categoryForMetadata(metadata.category, resolvedCategories);
    }
    if (!category) {
      if (metadata.category.startsWith('#'))
        throw new Error(`分类 ${metadata.category} 不存在，请选择已有分类或输入新分类名称。`);
      try {
        category = await adminApi.createCategory({ name: metadata.category });
      } catch (error) {
        if (!(error instanceof ApiError) || error.status !== 409) throw error;
        category = (await adminApi.listCategories()).categories.find((item) => item.name === metadata.category);
        if (!category) throw error;
      }
      resolvedCategories.push(category);
    }
    categoryId = String(category.id);
  }
  const tagIds = metadata?.tags ? ([] as number[]) : [...form.tagIds];
  let refreshedTags = false;
  for (const name of metadata?.tags ?? []) {
    let tag = resolvedTags.find((item) => item.name === name);
    if (!tag && !refreshedTags) {
      const refreshed = (await adminApi.listTags()).tags;
      resolvedTags.push(...refreshed.filter((item) => !resolvedTags.some((existing) => existing.id === item.id)));
      refreshedTags = true;
      tag = resolvedTags.find((item) => item.name === name);
    }
    if (!tag) {
      try {
        tag = await adminApi.createTag({ name });
      } catch (error) {
        if (!(error instanceof ApiError) || error.status !== 409) throw error;
        tag = (await adminApi.listTags()).tags.find((item) => item.name === name);
        if (!tag) throw error;
      }
      resolvedTags.push(tag);
    }
    if (!tagIds.includes(tag.id)) tagIds.push(tag.id);
  }
  return { form: { ...form, categoryId, tagIds }, categories: resolvedCategories, tags: resolvedTags };
}
