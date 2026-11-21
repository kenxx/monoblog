function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

export interface ArticleMetadata {
  headline: string;
  publishedAt: string | null;
  updatedAt: string;
  coverUrl: string | null;
}

function socialImage(coverUrl: string | null | undefined, canonical: string): string | undefined {
  if (!coverUrl) return undefined;
  try {
    const url = new URL(coverUrl, canonical);
    if (['https:', 'http:'].includes(url.protocol) && !url.username && !url.password) return url.href;
  } catch {
    // An invalid optional cover must not prevent publication.
  }
  return undefined;
}

function blogPosting(
  opts: { canonical: string; description?: string },
  article: ArticleMetadata,
  image?: string,
): string {
  const data = JSON.stringify({
    '@context': 'https://schema.org',
    '@type': 'BlogPosting',
    mainEntityOfPage: opts.canonical,
    headline: article.headline,
    description: opts.description,
    datePublished: article.publishedAt ?? undefined,
    dateModified: article.updatedAt,
    image,
  }).replace(/</g, '\\u003c');
  return `<script type="application/ld+json">${data}</script>\n`;
}

export function shell(opts: {
  title: string;
  siteTitle: string;
  styles: string[];
  description?: string;
  canonical: string;
  article?: ArticleMetadata;
  body: string;
  scripts?: string[];
}): string {
  const desc = opts.description ? `\n<meta name="description" content="${escapeHtml(opts.description)}">` : '';
  const meta = (key: 'name' | 'property', name: string, value: string) =>
    `<meta ${key}="${name}" content="${escapeHtml(value)}">`;
  const image = socialImage(opts.article?.coverUrl, opts.canonical);
  const social = [
    meta('property', 'og:type', opts.article ? 'article' : 'website'),
    meta('property', 'og:title', opts.title),
    meta('property', 'og:site_name', opts.siteTitle),
    meta('property', 'og:url', opts.canonical),
    ...(opts.description ? [meta('property', 'og:description', opts.description)] : []),
    ...(image ? [meta('property', 'og:image', image)] : []),
    meta('name', 'twitter:card', image ? 'summary_large_image' : 'summary'),
  ].join('\n');
  const structured = opts.article ? blogPosting(opts, opts.article, image) : '';
  const scripts = (opts.scripts ?? []).map((s) => `<script type="module" src="${escapeHtml(s)}"></script>`).join('\n');
  const styles = opts.styles.map((href) => `<link rel="stylesheet" href="${escapeHtml(href)}">`).join('\n');
  const scriptBlock = scripts ? `\n${scripts}` : '';
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<title>${escapeHtml(opts.title)}</title>${desc}
<link rel="canonical" href="${escapeHtml(opts.canonical)}">
${social}
${structured}${styles}
<link rel="alternate" type="application/rss+xml" title="${escapeHtml(opts.siteTitle)}" href="/feed.xml">${scriptBlock}
</head>
<body>
${opts.body}
</body>
</html>
`;
}
