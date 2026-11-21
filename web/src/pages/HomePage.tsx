import { ReaderHeading } from '../components/ReaderHeading';
import { Layout } from '../components/Layout';
import type { ContentPage, ContentPost, SiteInfo } from '../lib/content';
import { formatDate } from '../lib/date';

function PostItem({ post }: { post: ContentPost }) {
  return (
    <li>
      <a href={`/posts/${encodeURIComponent(post.slug)}/`} className="reader-link text-lg font-semibold">
        {post.title}
      </a>
      <div className="mt-1 text-sm reader-meta">
        <time dateTime={post.publishedAt ?? ''}>{formatDate(post.publishedAt)}</time>
        {post.category && <span> · {post.category.name}</span>}
      </div>
      {post.summary && <p className="mt-1 reader-meta">{post.summary}</p>}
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
    <Layout
      site={site}
      navPages={navPages}
      currentPath={page === 1 ? '/' : undefined}
      sectionPath={page > 1 ? '/' : undefined}
    >
      <ReaderHeading label="写作" title="文章" />
      {featured?.coverUrl && (
        <section aria-labelledby="featured-heading" className="reader-panel mb-8 p-4 sm:p-6">
          <h2 id="featured-heading" className="reader-heading-label mb-3">
            近期推荐
          </h2>
          <ul className="space-y-3">
            <PostItem post={featured} />
          </ul>
          <img src={featured.coverUrl} alt="" className="mt-3 max-h-48 w-full rounded object-contain" />
        </section>
      )}
      {posts.length === 0 ? (
        <p className="reader-meta">还没有发布文章。</p>
      ) : regularPosts.length > 0 ? (
        <ul className="reader-collection">
          {regularPosts.map((p) => (
            <PostItem key={p.id} post={p} />
          ))}
        </ul>
      ) : null}
      {totalPages > 1 && (
        <nav className="mt-10 flex items-center justify-between text-sm" aria-label="分页">
          {page > 1 ? (
            <a href={page === 2 ? '/' : `/page/${page - 1}/`} className="reader-link">
              ← 上一页
            </a>
          ) : (
            <span />
          )}
          <span className="reader-meta">
            {page} / {totalPages}
          </span>
          {page < totalPages ? (
            <a href={`/page/${page + 1}/`} className="reader-link">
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
