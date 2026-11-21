import { ReaderHeading } from '../components/ReaderHeading';
import { Layout } from '../components/Layout';
import type { ContentPage, ContentPost, ContentTag, SiteInfo } from '../lib/content';
import { PostListRow } from '../components/PostListRow';

export function TagIndexPage({
  site,
  navPages,
  tags,
  counts,
}: {
  site: SiteInfo;
  navPages: ContentPage[];
  tags: ContentTag[];
  counts: Map<string, number>;
}) {
  return (
    <Layout site={site} navPages={navPages} currentPath="/tags/">
      <ReaderHeading label="浏览" title="标签" />
      {tags.length === 0 ? (
        <p className="reader-meta">还没有标签。</p>
      ) : (
        <ul className="flex flex-wrap gap-2">
          {tags.map((t) => (
            <li key={t.id}>
              <a href={`/tags/${encodeURIComponent(t.slug)}/`} className="reader-tag text-sm">
                {t.name}
                <span className="reader-count">×{counts.get(t.slug) ?? 0}</span>
              </a>
            </li>
          ))}
        </ul>
      )}
    </Layout>
  );
}

export function TagPage({
  site,
  navPages,
  tag,
  posts,
}: {
  site: SiteInfo;
  navPages: ContentPage[];
  tag: ContentTag;
  posts: ContentPost[];
}) {
  return (
    <Layout site={site} navPages={navPages} sectionPath="/tags/">
      <ReaderHeading
        label={
          <a className="reader-link" href="/tags/">
            标签
          </a>
        }
        title={tag.name}
      />
      {posts.length === 0 ? (
        <p className="reader-meta">这个标签下还没有文章。</p>
      ) : (
        <ul className="reader-collection">
          {posts.map((p) => (
            <PostListRow key={p.id} post={p} />
          ))}
        </ul>
      )}
    </Layout>
  );
}
