import { Layout } from '../components/Layout';
import { TableOfContents } from '../components/TableOfContents';
import type { ContentPage, ContentPost, SiteInfo } from '../lib/content';
import type { RenderedMarkdown } from '../lib/markdown';
import { formatDate } from '../lib/date';

/**
 * 文章页。
 *
 * bodyHtml 来自发布时 markdown.ts 的 remark/rehype 管线。
 * rendered.toc 非空时输出目录导航；post.commentsEnabled 时输出
 * 评论区挂载点（评论岛脚本由 site.tsx 注入，见 src/comments.ts）。
 */
export function PostPage({
  site,
  navPages,
  post,
  related = [],
  rendered,
  apiBase,
}: {
  site: SiteInfo;
  navPages: ContentPage[];
  post: ContentPost;
  related?: { title: string; slug: string }[];
  rendered: RenderedMarkdown;
  apiBase: string;
}) {
  return (
    <Layout site={site} navPages={navPages}>
      <article>
        <h1 className="text-3xl font-bold tracking-tight">{post.title}</h1>
        <div className="mt-2 text-sm text-neutral-500">
          <time dateTime={post.publishedAt ?? ''}>{formatDate(post.publishedAt)}</time>
          {post.category && (
            <span>
              {' · '}
              <a href={`/categories/${encodeURIComponent(post.category.slug)}/`} className="hover:underline">
                {post.category.name}
              </a>
            </span>
          )}
          {post.tags.length > 0 && (
            <span>
              {' · '}
              {post.tags.map((t, i) => (
                <span key={t.id}>
                  {i > 0 && '、'}
                  <a href={`/tags/${encodeURIComponent(t.slug)}/`} className="hover:underline">
                    {t.name}
                  </a>
                </span>
              ))}
            </span>
          )}
        </div>
        {post.coverUrl && (
          <img
            src={post.coverUrl}
            alt={`${post.title}的封面`}
            className="mt-6 max-h-[70vh] w-full rounded-lg object-contain"
          />
        )}
        <TableOfContents headings={rendered.toc} label="文章目录" />
        <div
          className="prose prose-neutral mt-6 max-w-none dark:prose-invert"
          dangerouslySetInnerHTML={{ __html: rendered.html }}
        />
      </article>
      {related.length > 0 && (
        <nav
          aria-labelledby="related-heading"
          className="mt-10 border-t border-neutral-200 pt-6 dark:border-neutral-800"
        >
          <h2 id="related-heading" className="mb-3 text-lg font-semibold">
            相关阅读
          </h2>
          <ul className="space-y-2">
            {related.map(({ slug, title }) => (
              <li key={slug}>
                <a href={`/posts/${encodeURIComponent(slug)}/`} className="text-sky-700 underline dark:text-sky-400">
                  {title}
                </a>
              </li>
            ))}
          </ul>
        </nav>
      )}
      {post.commentsEnabled && (
        <section
          className="comments mt-12 border-t border-neutral-200 pt-8 dark:border-neutral-800"
          data-comments
          data-slug={post.slug}
          data-api-base={apiBase}
        >
          <noscript>
            <p className="text-sm text-neutral-500">评论区需要启用 JavaScript 才能加载。</p>
          </noscript>
        </section>
      )}
    </Layout>
  );
}
