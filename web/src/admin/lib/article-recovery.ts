import type { PostDto } from '../api/client';
import type { ArticleForm } from './article-form';

const prefix = 'monoblog:article-recovery:v1:';

export interface ArticleRecovery {
  key: string;
  raw: string;
  form: ArticleForm;
  base: string | null;
  savedAt: number;
  slugTouched: boolean;
}

export function articleVersion(post: PostDto): string {
  return JSON.stringify([
    post.updated_at,
    post.published_at,
    post.status,
    post.title,
    post.slug,
    post.content_md,
    post.cover_url,
    post.summary,
    post.category_id,
    (post.tags ?? []).map((tag) => tag.id).sort((a, b) => a - b),
    post.comments_enabled,
    post.is_page,
    post.nav_order,
  ]);
}

function scope(article: number | 'new'): string {
  return `${prefix}${article}:`;
}

function isForm(value: unknown): value is ArticleForm {
  if (!value || typeof value !== 'object') return false;
  const form = value as Partial<ArticleForm>;
  return (
    [form.title, form.slug, form.categoryId, form.summary, form.content, form.coverUrl].every(
      (field) => typeof field === 'string',
    ) &&
    Array.isArray(form.tagIds) &&
    form.tagIds.every(Number.isSafeInteger) &&
    typeof form.navOrder === 'number' &&
    Number.isSafeInteger(form.navOrder) &&
    typeof form.commentsEnabled === 'boolean' &&
    typeof form.isPage === 'boolean'
  );
}

export function readArticleRecovery(storage: Storage, article: number | 'new', ownId: string): ArticleRecovery[] {
  const start = scope(article);
  const copies: ArticleRecovery[] = [];
  for (let i = 0; i < storage.length; i += 1) {
    const key = storage.key(i);
    if (!key?.startsWith(start) || key === start + ownId) continue;
    const raw = storage.getItem(key);
    if (!raw) continue;
    try {
      const value = JSON.parse(raw);
      if (
        isForm(value?.form) &&
        (value.base === null || typeof value.base === 'string') &&
        typeof value.slugTouched === 'boolean' &&
        Number.isFinite(value.savedAt) &&
        value.savedAt >= 0 &&
        value.savedAt <= 8.64e15
      ) {
        const { form, base, savedAt, slugTouched } = value;
        copies.push({ key, raw, form, base, savedAt, slugTouched });
      }
    } catch {
      // Ignore damaged or incompatible entries without removing anything.
    }
  }
  return copies.sort((a, b) => b.savedAt - a.savedAt);
}

export function writeArticleRecovery(
  storage: Storage,
  article: number | 'new',
  ownId: string,
  copy: Pick<ArticleRecovery, 'form' | 'base' | 'slugTouched'>,
): void {
  storage.setItem(scope(article) + ownId, JSON.stringify({ ...copy, savedAt: Date.now() }));
}

export function removeOwnRecovery(storage: Storage, article: number | 'new', ownId: string): void {
  storage.removeItem(scope(article) + ownId);
}

export function discardRecovery(storage: Storage, copy: ArticleRecovery): boolean {
  if (storage.getItem(copy.key) !== copy.raw) return false;
  storage.removeItem(copy.key);
  return true;
}

export function isRecoveryStorageEvent(event: StorageEvent): boolean {
  return event.key === null || event.key.startsWith(prefix);
}
