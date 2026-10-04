import { Layout } from '../components/Layout';
import type { ContentPage, ContentPost, SiteInfo } from '../lib/content';
import type { RenderedMarkdown } from '../lib/markdown';

/**
 * 文章页。
 *
 * bodyHtml 来自构建时 markdown.ts 的 remark/rehype 管线。
 * rendered.toc 非空时输出目录导航；post.commentsEnabled 时输出
 * 评论区挂载点（评论岛脚本由 prerender 注入，见 src/comments.ts）。
 */
export function PostPage({
  site,
  navPages,
  post,
  rendered,
  apiBase,
}: {
  site: SiteInfo;
  navPages: ContentPage[];
  post: ContentPost;
  rendered: RenderedMarkdown;
  apiBase: string;
}) {
  const date = post.publishedAt ? post.publishedAt.slice(0, 10) : '';
  return (
    <Layout site={site} navPages={navPages}>
      <article>
        <h1 className="text-3xl font-bold tracking-tight">{post.title}</h1>
        <div className="mt-2 text-sm text-neutral-500">
          <time dateTime={post.publishedAt ?? ''}>{date}</time>
          {post.category && (
            <span>
              {' · '}
              <a href={`/categories/${post.category.slug}/`} className="hover:underline">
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
                  <a href={`/tags/${t.slug}/`} className="hover:underline">
                    {t.name}
                  </a>
                </span>
              ))}
            </span>
          )}
        </div>
        {rendered.toc.length > 0 && (
          <nav className="toc mt-6" aria-label="文章目录">
            <p className="toc-title">目录</p>
            <ul>
              {rendered.toc.map((h) => (
                <li key={h.id} className={`toc-level-${h.level}`}>
                  <a href={`#${h.id}`}>{h.text}</a>
                </li>
              ))}
            </ul>
          </nav>
        )}
        <div
          className="prose prose-neutral mt-6 max-w-none dark:prose-invert"
          dangerouslySetInnerHTML={{ __html: rendered.html }}
        />
      </article>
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
