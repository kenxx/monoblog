import { readMetadata, writeMetadata } from '../../lib/markdown-metadata';
import type { AiContext, AiGenerateResult } from '../api/ai';
import type { CategoryDto, TagDto } from '../api/client';
import type { ArticleForm } from './article-form';

export function articleAiContext(form: ArticleForm, categories: CategoryDto[], tags: TagDto[]): AiContext {
  const parsed = readMetadata(form.content);
  if (parsed.error) throw new Error(parsed.error);
  const category = categories.find((item) => String(item.id) === form.categoryId);
  return {
    title: form.title,
    content_md: parsed.body,
    summary: form.summary,
    category: parsed.metadata?.category ?? category?.name ?? '',
    tags: parsed.metadata?.tags ?? tags.filter((tag) => form.tagIds.includes(tag.id)).map((tag) => tag.name),
  };
}

/** Full draft snapshots include hidden article settings and pending taxonomy names. */
export function articleAiSnapshot(form: ArticleForm): string {
  return JSON.stringify(form);
}

export function articleAiSuggestion(result: AiGenerateResult): string {
  if (result.action === 'category') return result.category?.trim() ?? '';
  if (result.action === 'tags') return result.tags?.join(', ') ?? '';
  return result.text?.trim() ?? '';
}

export function articleAiPatch(form: ArticleForm, result: AiGenerateResult): Partial<ArticleForm> {
  if (!articleAiSuggestion(result)) throw new Error('AI 未返回有效建议，请重新生成。');
  const text = result.text?.trim() ?? '';
  if (result.action === 'title') return { title: text, slug: form.slug };
  if (result.action === 'slug') {
    if (text.length > 200 || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(text)) {
      throw new Error('AI slug 必须是小写英文字母、数字和单个连字符，长度不超过 200。');
    }
    return { slug: text };
  }
  if (result.action === 'summary') return { summary: text };
  if (result.action === 'category')
    return { content: writeMetadata(form.content, { category: result.category!.trim() }) };
  if (result.action === 'tags') {
    const tags = [...new Set(result.tags?.map((tag) => tag.trim()).filter(Boolean))];
    if (tags.length < 1 || tags.length > 10) throw new Error('AI 标签数量必须为 1–10 个，请重新生成。');
    return { content: writeMetadata(form.content, { tags }) };
  }
  const original = readMetadata(form.content);
  const suggestion = readMetadata(text);
  if (original.error || suggestion.error) throw new Error(original.error || suggestion.error);
  if (!suggestion.body.trim()) throw new Error('AI 未返回有效正文，请重新生成。');
  // Only the body may change: keep the original metadata prefix byte for byte.
  return { content: original.prefix + suggestion.body };
}
