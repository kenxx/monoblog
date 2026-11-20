import { Layout } from '../components/Layout';
import type { ContentPage, ContentPost, SiteInfo } from '../lib/content';
import { formatDate } from '../lib/date';

function PostItem({ post }: { post: ContentPost }) {
  return (
    <li>
      <a
        href={`/posts/${encodeURIComponent(post.slug)}/`}
        className="text-lg font-semibold text-sky-700 hover:underline dark:text-sky-400"
      >
        {post.title}
      </a>
      <div className="mt-1 text-sm text-neutral-500">
        <time dateTime={post.publishedAt ?? ''}>{formatDate(post.publishedAt)}</time>
        {post.category && <span> · {post.category.name}</span>}
      </div>
      {post.summary && <p className="mt-1 text-neutral-600 dark:text-neutral-400">{post.summary}</p>}
    </li>
  );
}

export function HomePage({
  site,
  navPages,
  posts,
  featured,
  page,
  totalPages,
}: {
  site: SiteInfo;
  navPages: ContentPage[];
  posts: ContentPost[];
  featured?: ContentPost;
  page: number;
  totalPages: number;
}) {
  const regularPosts = posts.filter((post) => post.id !== featured?.id);
  return (
    <Layout site={site} navPages={navPages} currentPath={page === 1 ? '/' : undefined}>
      <h1 className="mb-6 text-2xl font-bold tracking-tight">文章</h1>
      {featured?.coverUrl && (
        <section
          aria-labelledby="featured-heading"
          className="mb-8 rounded-lg border border-neutral-200 p-4 dark:border-neutral-800"
        >
          <h2 id="featured-heading" className="mb-3 text-sm font-semibold">
            近期推荐
          </h2>
          <ul className="space-y-3">
            <PostItem post={featured} />
          </ul>
          <img src={featured.coverUrl} alt="" className="mt-3 max-h-48 w-full rounded object-contain" />
        </section>
      )}
      {posts.length === 0 ? (
        <p className="text-neutral-500">还没有发布文章。</p>
      ) : regularPosts.length > 0 ? (
        <ul className="space-y-6">
          {regularPosts.map((p) => (
            <PostItem key={p.id} post={p} />
          ))}
        </ul>
      ) : null}
      {totalPages > 1 && (
        <nav className="mt-10 flex items-center justify-between text-sm" aria-label="分页">
          {page > 1 ? (
            <a
              href={page === 2 ? '/' : `/page/${page - 1}/`}
              className="text-sky-700 hover:underline dark:text-sky-400"
            >
              ← 上一页
            </a>
          ) : (
            <span />
          )}
          <span className="text-neutral-500">
            {page} / {totalPages}
          </span>
          {page < totalPages ? (
            <a href={`/page/${page + 1}/`} className="text-sky-700 hover:underline dark:text-sky-400">
              下一页 →
            </a>
          ) : (
            <span />
          )}
        </nav>
      )}
    </Layout>
  );
}
