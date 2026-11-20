// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import type { ArticleForm } from './article-form';
import type { PostDto } from '../api/client';
import {
  articleVersion,
  discardRecovery,
  readArticleRecovery,
  removeOwnRecovery,
  writeArticleRecovery,
} from './article-recovery';

const form: ArticleForm = {
  title: '测试文章',
  slug: 'test',
  categoryId: '',
  tagIds: [2],
  summary: '',
  commentsEnabled: false,
  isPage: false,
  navOrder: 0,
  content: '# 正文',
  coverUrl: '',
};

describe('local draft recovery', () => {
  beforeEach(() => localStorage.clear());

  it('maintains independent copies per article and editor', () => {
    writeArticleRecovery(localStorage, 7, 'a', { form, base: 'base1', slugTouched: true });
    writeArticleRecovery(localStorage, 7, 'b', {
      form: { ...form, content: '另一个标签页' },
      base: 'base1',
      slugTouched: true,
    });
    writeArticleRecovery(localStorage, 8, 'a', { form, base: 'base2', slugTouched: true });
    expect(readArticleRecovery(localStorage, 7, 'a').map((copy) => copy.form.content)).toEqual(['另一个标签页']);
    expect(readArticleRecovery(localStorage, 'new', 'a')).toEqual([]);
    removeOwnRecovery(localStorage, 7, 'a');
    expect(readArticleRecovery(localStorage, 7, 'b')).toEqual([]);
    expect(readArticleRecovery(localStorage, 7, 'new-editor')).toHaveLength(1);
    expect(readArticleRecovery(localStorage, 8, 'new-editor')).toHaveLength(1);
  });

  it('skips damaged entries and does not remove a newer recovery copy', () => {
    localStorage.setItem('monoblog:article-recovery:v1:7:damaged', 'not JSON');
    writeArticleRecovery(localStorage, 7, 'a', { form, base: 'base1', slugTouched: true });
    const [copy] = readArticleRecovery(localStorage, 7, 'b');
    expect(copy.form.title).toBe(form.title);
    writeArticleRecovery(localStorage, 7, 'a', {
      form: { ...form, content: '更新后的正文' },
      base: 'base1',
      slugTouched: true,
    });
    expect(discardRecovery(localStorage, copy)).toBe(false);
    const [updated] = readArticleRecovery(localStorage, 7, 'b');
    expect(updated.form.content).toBe('更新后的正文');
    expect(discardRecovery(localStorage, updated)).toBe(true);
  });

  it('detects distinct server content even with the same database timestamp', () => {
    const current = { revision: 1, updated_at: 'same-second', content_md: '# A', tags: [] } as unknown as PostDto;
    expect(articleVersion(current)).toBe('r:1');
    expect(articleVersion({ ...current, revision: 2, content_md: '# B' })).not.toBe(articleVersion(current));
  });
});
