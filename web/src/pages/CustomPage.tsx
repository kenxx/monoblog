import { Layout } from '../components/Layout';
import type { ContentPage, SiteInfo } from '../lib/content';
import type { RenderedMarkdown } from '../lib/markdown';

/** 自定义导航页（/pages/<slug>/）：标题 + 构建期渲染的正文，可带目录。 */
export function CustomPage({
  site,
  navPages,
  page,
  rendered,
}: {
  site: SiteInfo;
  navPages: ContentPage[];
  page: ContentPage;
  rendered: RenderedMarkdown;
}) {
  return (
    <Layout site={site} navPages={navPages}>
      <article>
        <h1 className="text-3xl font-bold tracking-tight">{page.title}</h1>
        {rendered.toc.length > 0 && (
          <nav className="toc mt-6" aria-label="页面目录">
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
    </Layout>
  );
}
