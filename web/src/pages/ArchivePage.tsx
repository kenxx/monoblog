import { ReaderHeading } from '../components/ReaderHeading';
import { Layout } from '../components/Layout';
import type { ContentPage, ContentPost, SiteInfo } from '../lib/content';
import { formatDate } from '../lib/date';

/** 按年 / 月分组的时间轴归档。 */
export function ArchivePage({
  site,
  navPages,
  posts,
}: {
  site: SiteInfo;
  navPages: ContentPage[];
  posts: ContentPost[];
}) {
  const years = new Map<string, Map<string, ContentPost[]>>();
  for (const p of posts) {
    const d = (p.publishedAt ?? p.updatedAt).slice(0, 10);
    const year = d.slice(0, 4);
    const month = d.slice(5, 7);
    if (!years.has(year)) years.set(year, new Map());
    const months = years.get(year)!;
    if (!months.has(month)) months.set(month, []);
    months.get(month)!.push(p);
  }
  const sortedYears = [...years.keys()].sort((a, b) => b.localeCompare(a));

  return (
    <Layout site={site} navPages={navPages} currentPath="/archive/">
      <ReaderHeading label="时间轴" title="归档" />
      {posts.length === 0 ? (
        <p className="reader-meta">还没有发布文章。</p>
      ) : (
        <div className="archive-timeline">
          {sortedYears.map((year) => (
            <section key={year} className="mb-8">
              <h2 className="mb-3 font-mono text-xl font-bold">{year}</h2>
              {[...years.get(year)!.keys()]
                .sort((a, b) => b.localeCompare(a))
                .map((month) => (
                  <div key={month} className="mb-4">
                    <h3 className="mb-2 text-sm font-semibold reader-meta">{month} 月</h3>
                    <ul className="space-y-2 border-l-2 reader-rule pl-4">
                      {years
                        .get(year)!
                        .get(month)!
                        .map((p) => (
                          <li key={p.id} className="flex items-baseline gap-3">
                            <time dateTime={p.publishedAt ?? ''} className="shrink-0 text-sm reader-meta">
                              {formatDate(p.publishedAt)}
                            </time>
                            <a href={`/posts/${encodeURIComponent(p.slug)}/`} className="reader-link">
                              {p.title}
                            </a>
                          </li>
                        ))}
                    </ul>
                  </div>
                ))}
            </section>
          ))}
        </div>
      )}
    </Layout>
  );
}
