import type { ContentPost, SiteContent } from '../src/lib/content.js';

function escapeXml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function buildFeed(content: SiteContent, sortedPosts: ContentPost[], baseUrl: string): string {
  const items = sortedPosts
    .slice(0, 20)
    .map((p) => {
      const link = `${baseUrl}/posts/${encodeURIComponent(p.slug)}/`;
      const pubDate = p.publishedAt ? new Date(p.publishedAt).toUTCString() : '';
      return [
        '  <item>',
        `    <title>${escapeXml(p.title)}</title>`,
        `    <link>${escapeXml(link)}</link>`,
        `    <guid isPermaLink="true">${escapeXml(link)}</guid>`,
        pubDate ? `    <pubDate>${pubDate}</pubDate>` : '',
        p.summary ? `    <description>${escapeXml(p.summary)}</description>` : '',
        '  </item>',
      ]
        .filter(Boolean)
        .join('\n');
    })
    .join('\n');
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<rss version="2.0">',
    '<channel>',
    `  <title>${escapeXml(content.site.title)}</title>`,
    `  <link>${escapeXml(baseUrl)}</link>`,
    `  <description>${escapeXml(content.site.subtitle)}</description>`,
    `  <lastBuildDate>${new Date(content.generatedAt).toUTCString()}</lastBuildDate>`,
    items,
    '</channel>',
    '</rss>',
    '',
  ].join('\n');
}

export interface SitemapUrl {
  loc: string;
  lastmod?: string;
}

export function buildSitemap(urls: SitemapUrl[]): string {
  const body = urls
    .map(
      (u) =>
        `  <url>\n    <loc>${escapeXml(u.loc)}</loc>` +
        (u.lastmod ? `\n    <lastmod>${u.lastmod}</lastmod>` : '') +
        '\n  </url>',
    )
    .join('\n');
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    body,
    '</urlset>',
    '',
  ].join('\n');
}
