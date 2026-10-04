import { Layout } from '../components/Layout';
import type {
  ContentCategory,
  ContentPage,
  ContentPost,
  SiteInfo,
} from '../lib/content';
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

export function CategoryIndexPage({
  site,
  navPages,
  categories,
  counts,
}: {
  site: SiteInfo;
  navPages: ContentPage[];
  categories: ContentCategory[];
  counts: Map<string, number>;
}) {
  return (
    <Layout site={site} navPages={navPages}>
      <h1 className="mb-6 text-2xl font-bold tracking-tight">分类</h1>
      {categories.length === 0 ? (
        <p className="text-neutral-500">还没有分类。</p>
      ) : (
        <ul className="space-y-4">
          {categories.map((c) => (
            <li key={c.id}>
              <a
                href={`/categories/${c.slug}/`}
                className="text-lg font-semibold text-sky-700 hover:underline dark:text-sky-400"
              >
                {c.name}
              </a>
              <span className="ml-2 text-sm text-neutral-400">
                ×{counts.get(c.slug) ?? 0}
              </span>
              {c.description && (
                <p className="mt-1 text-sm text-neutral-500">{c.description}</p>
              )}
            </li>
          ))}
        </ul>
      )}
    </Layout>
  );
}

export function CategoryPage({
  site,
  navPages,
  category,
  posts,
}: {
  site: SiteInfo;
  navPages: ContentPage[];
  category: ContentCategory;
  posts: ContentPost[];
}) {
  return (
    <Layout site={site} navPages={navPages}>
      <p className="text-sm text-neutral-500">
        <a href="/categories/" className="hover:underline">
          分类
        </a>{' '}
        /
      </p>
      <h1 className="mb-6 mt-1 text-2xl font-bold tracking-tight">{category.name}</h1>
      {category.description && (
        <p className="mb-6 text-neutral-500">{category.description}</p>
      )}
      {posts.length === 0 ? (
        <p className="text-neutral-500">这个分类下还没有文章。</p>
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
