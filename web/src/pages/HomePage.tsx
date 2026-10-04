import { Layout } from '../components/Layout';
import type { ContentPage, ContentPost, SiteInfo } from '../lib/content';

export function formatDate(iso: string | null): string {
  return iso ? iso.slice(0, 10) : '';
}

function PostItem({ post }: { post: ContentPost }) {
  return (
    <li>
      <a
        href={`/posts/${post.slug}/`}
        className="text-lg font-semibold text-sky-700 hover:underline dark:text-sky-400"
      >
        {post.title}
      </a>
      <div className="mt-1 text-sm text-neutral-500">
        <time dateTime={post.publishedAt ?? ''}>{formatDate(post.publishedAt)}</time>
        {post.category && <span> · {post.category.name}</span>}
      </div>
      {post.summary && (
        <p className="mt-1 text-neutral-600 dark:text-neutral-400">{post.summary}</p>
      )}
    </li>
  );
}

export function HomePage({
  site,
  navPages,
  posts,
  page,
  totalPages,
}: {
  site: SiteInfo;
  navPages: ContentPage[];
  posts: ContentPost[];
  page: number;
  totalPages: number;
}) {
  return (
    <Layout site={site} navPages={navPages}>
      <h1 className="mb-6 text-2xl font-bold tracking-tight">文章</h1>
      {posts.length === 0 ? (
        <p className="text-neutral-500">还没有发布文章。</p>
      ) : (
        <ul className="space-y-6">
          {posts.map((p) => (
            <PostItem key={p.id} post={p} />
          ))}
        </ul>
      )}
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
            <a
              href={`/page/${page + 1}/`}
              className="text-sky-700 hover:underline dark:text-sky-400"
            >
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
