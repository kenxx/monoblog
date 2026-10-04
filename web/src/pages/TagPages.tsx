import { Layout } from '../components/Layout';
import type { ContentPage, ContentPost, ContentTag, SiteInfo } from '../lib/content';
import { formatDate } from './HomePage';

function PostLine({ post }: { post: ContentPost }) {
  return (
    <li className="flex items-baseline gap-3">
      <time
        dateTime={post.publishedAt ?? ''}
        className="shrink-0 text-sm text-neutral-500"
      >
        {formatDate(post.publishedAt)}
      </time>
      <a
        href={`/posts/${post.slug}/`}
        className="font-medium text-sky-700 hover:underline dark:text-sky-400"
      >
        {post.title}
      </a>
    </li>
  );
}

export function TagIndexPage({
  site,
  navPages,
  tags,
  counts,
}: {
  site: SiteInfo;
  navPages: ContentPage[];
  tags: ContentTag[];
  counts: Map<string, number>;
}) {
  return (
    <Layout site={site} navPages={navPages}>
      <h1 className="mb-6 text-2xl font-bold tracking-tight">标签</h1>
      {tags.length === 0 ? (
        <p className="text-neutral-500">还没有标签。</p>
      ) : (
        <ul className="flex flex-wrap gap-2">
          {tags.map((t) => (
            <li key={t.id}>
              <a
                href={`/tags/${t.slug}/`}
                className="inline-block rounded-full border border-neutral-200 px-3 py-1 text-sm text-neutral-700 hover:border-sky-500 hover:text-sky-700 dark:border-neutral-700 dark:text-neutral-300"
              >
                {t.name}
                <span className="ml-1 text-neutral-400">×{counts.get(t.slug) ?? 0}</span>
              </a>
            </li>
          ))}
        </ul>
      )}
    </Layout>
  );
}

export function TagPage({
  site,
  navPages,
  tag,
  posts,
}: {
  site: SiteInfo;
  navPages: ContentPage[];
  tag: ContentTag;
  posts: ContentPost[];
}) {
  return (
    <Layout site={site} navPages={navPages}>
      <p className="text-sm text-neutral-500">
        <a href="/tags/" className="hover:underline">
          标签
        </a>{' '}
        /
      </p>
      <h1 className="mb-6 mt-1 text-2xl font-bold tracking-tight">{tag.name}</h1>
      {posts.length === 0 ? (
        <p className="text-neutral-500">这个标签下还没有文章。</p>
      ) : (
        <ul className="space-y-3">
          {posts.map((p) => (
            <PostLine key={p.id} post={p} />
          ))}
        </ul>
      )}
    </Layout>
  );
}
