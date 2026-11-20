import type { ContentPost } from '../src/lib/content.js';

function topicsFor(post: ContentPost) {
  return [
    ...new Set([
      ...(post.category ? [`category:${post.category.slug}`] : []),
      ...post.tags.map((tag) => `tag:${tag.slug}`),
    ]),
  ].sort();
}

export function relatedPostsFor(posts: ContentPost[]) {
  const byTopic = new Map<string, number[]>();
  const profileById = new Map<ContentPost['id'], string[]>();
  posts.forEach((post, index) => {
    const topics = topicsFor(post);
    profileById.set(post.id, topics);
    for (const topic of topics) {
      const group = byTopic.get(topic);
      if (group) group.push(index);
      else byTopic.set(topic, [index]);
    }
  });

  // The same topic profile ranks all candidates identically. Keep four results
  // so excluding the current post still leaves up to three neighbors.
  const bestByProfile = new Map<string, number[]>();
  return (current: ContentPost) => {
    const topics = profileById.get(current.id) ?? topicsFor(current);
    const key = JSON.stringify(topics);
    let best = bestByProfile.get(key);
    if (!best) {
      const scores = new Map<number, number>();
      for (const topic of topics) {
        for (const index of byTopic.get(topic) ?? []) scores.set(index, (scores.get(index) ?? 0) + 1);
      }
      best = [];
      for (const [index, score] of scores) {
        const position = best.findIndex((other) => {
          const otherScore = scores.get(other) ?? 0;
          return score > otherScore || (score === otherScore && index < other);
        });
        if (position >= 0) best.splice(position, 0, index);
        else if (best.length < 4) best.push(index);
        if (best.length > 4) best.pop();
      }
      bestByProfile.set(key, best);
    }
    return best
      .filter((index) => posts[index].id !== current.id)
      .slice(0, 3)
      .map((index) => {
        const { title, slug } = posts[index];
        return { title, slug };
      });
  };
}
