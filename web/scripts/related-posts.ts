import type { ContentPost } from '../src/lib/content.js';

export function relatedPostsFor(posts: ContentPost[]) {
  const byTopic = new Map<string, ContentPost[]>();
  function topics(post: ContentPost) {
    return new Set([
      ...(post.category ? [`category:${post.category.slug}`] : []),
      ...post.tags.map((tag) => `tag:${tag.slug}`),
    ]);
  }
  const position = new Map(posts.map((post, index) => [post.id, index]));
  for (const post of posts) {
    for (const topic of topics(post)) {
      const group = byTopic.get(topic);
      if (group) group.push(post);
      else byTopic.set(topic, [post]);
    }
  }
  return (current: ContentPost) => {
    const scored = new Map<ContentPost['id'], { post: ContentPost; score: number }>();
    for (const topic of topics(current)) {
      for (const post of byTopic.get(topic) ?? []) {
        if (post.id === current.id) continue;
        const previous = scored.get(post.id);
        scored.set(post.id, { post, score: (previous?.score ?? 0) + 1 });
      }
    }
    return [...scored.values()]
      .sort((a, b) => b.score - a.score || (position.get(a.post.id) ?? 0) - (position.get(b.post.id) ?? 0))
      .slice(0, 3)
      .map(({ post: { title, slug } }) => ({ title, slug }));
  };
}
