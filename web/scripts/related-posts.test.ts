import { describe, expect, it } from 'vitest';
import type { ContentPost } from '../src/lib/content.js';
import { relatedPostsFor } from './related-posts.js';

const post = (id: number, tags: string[], category?: string): ContentPost => ({
  id,
  title: `Article ${id}`,
  slug: `post-${id}`,
  summary: '',
  contentMd: '',
  category: category ? { id: 1, slug: category, name: category, description: '' } : null,
  tags: tags.map((slug, index) => ({ id: index, slug, name: slug })),
  publishedAt: null,
  updatedAt: '2026-01-01T00:00:00Z',
  commentsEnabled: false,
});

describe('related article index', () => {
  it('ranks shared category and unique tags, breaking ties by input order', () => {
    const current = post(1, ['a', 'b'], 'cat');
    const best = post(2, ['a', 'b'], 'cat');
    const good = post(3, ['a', 'a'], 'cat');
    const tie = post(4, ['b', 'a'], 'other');
    const none = post(5, ['cat']);
    const find = relatedPostsFor([tie, good, best, none, current]);
    expect(find(current).map((entry) => entry.slug)).toEqual(['post-2', 'post-4', 'post-3']);
    expect(find(none)).toEqual([]);
  });

  it('uses the fourth candidate when an article with an identical profile is in the top three', () => {
    const posts = [1, 2, 3, 4, 5].map((id) => post(id, id % 2 ? ['b', 'a'] : ['a', 'b'], 'same'));
    const find = relatedPostsFor(posts);
    expect(find(posts[0]).map((item) => item.slug)).toEqual(['post-2', 'post-3', 'post-4']);
    expect(find(posts[1]).map((item) => item.slug)).toEqual(['post-1', 'post-3', 'post-4']);
    expect(find(posts[4]).map((item) => item.slug)).toEqual(['post-1', 'post-2', 'post-3']);
  });
});
