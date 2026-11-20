import type { ContentPost } from '../src/lib/content.js';

export function indexPostTaxonomy(posts: ContentPost[]) {
  const byTag = new Map<string, ContentPost[]>();
  const byCategory = new Map<string, ContentPost[]>();
  const add = (index: Map<string, ContentPost[]>, key: string, post: ContentPost) => {
    const group = index.get(key);
    if (group) group.push(post);
    else index.set(key, [post]);
  };
  for (const post of posts) {
    if (post.category) add(byCategory, post.category.slug, post);
    for (const slug of new Set(post.tags.map((tag) => tag.slug))) add(byTag, slug, post);
  }
  return { byTag, byCategory };
}

export function countPosts(index: Map<string, ContentPost[]>) {
  return new Map([...index].map(([slug, group]) => [slug, group.length]));
}
