import { ReaderHeading } from '../components/ReaderHeading';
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
    <Layout site={site} navPages={navPages} sectionPath="/">
      <article>
        <ReaderHeading label="文章" title={post.title} />
        <div className="reader-meta flex flex-wrap gap-x-3 gap-y-1 text-sm">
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
            className="reader-panel mt-6 max-h-[70vh] w-full object-contain"
          />
        )}
        <TableOfContents headings={rendered.toc} label="文章目录" />
        <div className="prose reader-reading mt-6 max-w-none" dangerouslySetInnerHTML={{ __html: rendered.html }} />
      </article>
      {related.length > 0 && (
        <nav aria-labelledby="related-heading" className="mt-10 border-t reader-rule pt-6">
          <h2 id="related-heading" className="mb-3 text-lg font-semibold">
            相关阅读
          </h2>
          <ul className="space-y-2">
            {related.map(({ slug, title }) => (
              <li key={slug}>
                <a href={`/posts/${encodeURIComponent(slug)}/`} className="reader-link underline">
                  {title}
                </a>
              </li>
            ))}
          </ul>
        </nav>
      )}
      {post.commentsEnabled && (
        <section
          className="comments mt-12 border-t reader-rule pt-8"
          data-comments
          data-slug={post.slug}
          data-api-base={apiBase}
        >
          <noscript>
            <p className="text-sm reader-meta">评论区需要启用 JavaScript 才能加载。</p>
          </noscript>
        </section>
      )}
    </Layout>
  );
}
