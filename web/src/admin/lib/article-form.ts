import type { CategoryDto, TagDto } from '../api/client';
import { readMetadata, writeMetadata } from '../../lib/markdown-metadata';
import type { MarkdownMetadata } from '../../lib/markdown-metadata';
import { asciiSlug } from './slug';

export interface ArticleForm {
  title: string;
  slug: string;
  categoryId: string;
  tagIds: number[];
  summary: string;
  commentsEnabled: boolean;
  isPage: boolean;
  navOrder: number;
  content: string;
  coverUrl: string;
}
export type FormUpdate = Partial<ArticleForm> | ((form: ArticleForm) => Partial<ArticleForm>);

export function categoryForMetadata(value: string, categories: CategoryDto[]): CategoryDto | undefined {
  return categories.find((category) =>
    value.startsWith('#') ? category.slug === value.slice(1) : category.name === value,
  );
}

export function metadataForForm(form: ArticleForm, categories: CategoryDto[], tags: TagDto[]): MarkdownMetadata {
  const category = categories.find((item) => String(item.id) === form.categoryId);
  return {
    title: form.title,
    slug: form.slug,
    summary: form.summary,
    cover: form.coverUrl,
    category: category ? `#${category.slug}` : form.categoryId ? undefined : '',
    tags: form.tagIds
      .map((id) => tags.find((tag) => tag.id === id)?.name)
      .filter((name): name is string => name !== undefined),
  };
}

/** Source edits change fields; visual field edits patch just those YAML keys and leave body alone. */
export function updateArticleForm(
  current: ArticleForm,
  patch: Partial<ArticleForm>,
  categories: CategoryDto[],
  tags: TagDto[],
  options: { slugTouched: boolean; slugLocked: boolean },
) {
  const next = { ...current, ...patch };
  if (patch.content !== undefined) {
    const { metadata, error } = readMetadata(patch.content);
    if (!error && metadata) {
      for (const [key, field] of [
        ['title', 'title'],
        ['summary', 'summary'],
        ['cover', 'coverUrl'],
      ] as const) {
        if (metadata[key] !== undefined) next[field] = metadata[key];
      }
      if (metadata.slug !== undefined && !options.slugLocked) next.slug = metadata.slug;
      if (metadata.category !== undefined)
        next.categoryId = String(categoryForMetadata(metadata.category, categories)?.id ?? '');
      if (metadata.tags !== undefined)
        next.tagIds = tags.filter((tag) => metadata.tags!.includes(tag.name)).map((tag) => tag.id);
      if (
        metadata.title !== undefined &&
        metadata.title !== current.title &&
        !options.slugTouched &&
        !options.slugLocked &&
        (metadata.slug === undefined || metadata.slug === current.slug)
      ) {
        next.slug = asciiSlug(next.title);
        next.content = writeMetadata(next.content, { slug: next.slug });
      }
    }
    return next;
  }
  if (patch.title !== undefined && !options.slugTouched) next.slug = asciiSlug(patch.title);
  const changes: Record<string, unknown> = {};
  for (const [field, key] of [
    ['title', 'title'],
    ['slug', 'slug'],
    ['summary', 'summary'],
    ['coverUrl', 'cover'],
  ] as const) {
    if (patch[field] !== undefined || (key === 'slug' && patch.title !== undefined && !options.slugTouched))
      changes[key] = next[field];
  }
  if (patch.categoryId !== undefined) {
    const category = categories.find((category) => String(category.id) === next.categoryId);
    changes.category = category ? `#${category.slug}` : '';
  }
  const originalMetadata = readMetadata(current.content);
  if (patch.tagIds !== undefined) {
    const existing = originalMetadata.metadata?.tags ?? [];
    const pending = existing.filter((name) => !tags.some((tag) => tag.name === name));
    changes.tags = [...new Set([...metadataForForm(next, categories, tags).tags!, ...pending])];
  }
  if (Object.keys(changes).length > 0 && !originalMetadata.error) {
    next.content = writeMetadata(
      current.content,
      originalMetadata.hasMetadata ? changes : metadataForForm(next, categories, tags),
    );
  }
  return next;
}

export function syncArticleMetadata(form: ArticleForm, categories: CategoryDto[], tags: TagDto[]): string {
  const parsed = readMetadata(form.content);
  if (parsed.error) throw new Error(parsed.error);
  return writeMetadata(form.content, metadataForForm(form, categories, tags));
}
