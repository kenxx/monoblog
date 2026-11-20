import { Layout } from '../components/Layout';
import { TableOfContents } from '../components/TableOfContents';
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
    <Layout site={site} navPages={navPages} currentPath={`/pages/${encodeURIComponent(page.slug)}/`}>
      <article>
        <h1 className="text-3xl font-bold tracking-tight">{page.title}</h1>
        <TableOfContents headings={rendered.toc} label="页面目录" />
        <div
          className="prose prose-neutral mt-6 max-w-none dark:prose-invert"
          dangerouslySetInnerHTML={{ __html: rendered.html }}
        />
      </article>
    </Layout>
  );
}
