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
    <Layout site={site} navPages={navPages}>
      <h1 className="mb-6 text-2xl font-bold tracking-tight">归档</h1>
      {posts.length === 0 ? (
        <p className="text-neutral-500">还没有发布文章。</p>
      ) : (
        <div className="archive-timeline">
          {sortedYears.map((year) => (
            <section key={year} className="mb-8">
              <h2 className="mb-3 text-xl font-bold">{year}</h2>
              {[...years.get(year)!.keys()]
                .sort((a, b) => b.localeCompare(a))
                .map((month) => (
                  <div key={month} className="mb-4">
                    <h3 className="mb-2 text-sm font-semibold text-neutral-500">
                      {month} 月
                    </h3>
                    <ul className="space-y-2 border-l-2 border-neutral-200 pl-4 dark:border-neutral-800">
                      {years
                        .get(year)!
                        .get(month)!
                        .map((p) => (
                          <li key={p.id} className="flex items-baseline gap-3">
                            <time
                              dateTime={p.publishedAt ?? ''}
                              className="shrink-0 text-sm text-neutral-500"
                            >
                              {formatDate(p.publishedAt)}
                            </time>
                            <a
                              href={`/posts/${encodeURIComponent(p.slug)}/`}
                              className="text-sky-700 hover:underline dark:text-sky-400"
                            >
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
