import { ReaderHeading } from '../components/ReaderHeading';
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
        <ReaderHeading label="页面" title={page.title} />
        <TableOfContents headings={rendered.toc} label="页面目录" />
        <div className="prose reader-reading mt-6 max-w-none" dangerouslySetInnerHTML={{ __html: rendered.html }} />
      </article>
    </Layout>
  );
}
