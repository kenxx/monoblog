import { ReaderHeading } from '../components/ReaderHeading';
import { Layout } from '../components/Layout';
import type { ContentCategory, ContentPage, ContentPost, SiteInfo } from '../lib/content';
import { PostListRow } from '../components/PostListRow';

export function CategoryIndexPage({
  site,
  navPages,
  categories,
  counts,
}: {
  site: SiteInfo;
  navPages: ContentPage[];
  categories: ContentCategory[];
  counts: Map<string, number>;
}) {
  return (
    <Layout site={site} navPages={navPages} currentPath="/categories/">
      <ReaderHeading label="浏览" title="分类" />
      {categories.length === 0 ? (
        <p className="reader-meta">还没有分类。</p>
      ) : (
        <ul className="reader-collection">
          {categories.map((c) => (
            <li key={c.id}>
              <a href={`/categories/${encodeURIComponent(c.slug)}/`} className="reader-link text-lg font-semibold">
                {c.name}
              </a>
              <span className="reader-count ml-2">×{counts.get(c.slug) ?? 0}</span>
              {c.description && <p className="mt-1 text-sm reader-meta">{c.description}</p>}
            </li>
          ))}
        </ul>
      )}
    </Layout>
  );
}

export function CategoryPage({
  site,
  navPages,
  category,
  posts,
}: {
  site: SiteInfo;
  navPages: ContentPage[];
  category: ContentCategory;
  posts: ContentPost[];
}) {
  return (
    <Layout site={site} navPages={navPages} sectionPath="/categories/">
      <ReaderHeading
        label={
          <a className="reader-link" href="/categories/">
            分类
          </a>
        }
        title={category.name}
        description={category.description}
      />
      {posts.length === 0 ? (
        <p className="reader-meta">这个分类下还没有文章。</p>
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
