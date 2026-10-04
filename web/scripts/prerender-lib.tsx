/**
 * 预渲染的页面装配逻辑（可被测试直接 import）。
 *
 * buildSite(content, opts) -> [{ relPath, html }]，覆盖公开站全部页面：
 * 首页（含分页）、文章页、标签（索引 / 详情）、分类（索引 / 详情）、
 * 时间轴归档、自定义导航页、相册（索引 / 网格 / 单张大图）、feed.xml、sitemap.xml。
 *
 * 渐进增强脚本按需注入（只有含表格 / 代码块 / 评论区的页面才有
 * <script type="module"> 标签；Vite 构建时会把它们打包成带哈希的产物）：
 * - /src/enhancements/table-sort.ts  表格点击排序
 * - /src/enhancements/code-tools.ts   代码复制 + 长代码折叠
 * - /src/comments.ts                  评论岛（仅 commentsEnabled 的文章页）
 */
import { renderToStaticMarkup } from 'react-dom/server';
import type {
  ContentPost,
  SiteContent,
} from '../src/lib/content.js';
import { renderMarkdownFull, type RenderedMarkdown } from '../src/lib/markdown.js';
import { AlbumIndexPage, AlbumPage, PhotoPage } from '../src/pages/AlbumPages.js';
import { ArchivePage } from '../src/pages/ArchivePage.js';
import { CategoryIndexPage, CategoryPage } from '../src/pages/CategoryPages.js';
import { CustomPage } from '../src/pages/CustomPage.js';
import { HomePage } from '../src/pages/HomePage.js';
import { PostPage } from '../src/pages/PostPage.js';
import { TagIndexPage, TagPage } from '../src/pages/TagPages.js';

export interface BuildOptions {
  /** 站点基地址，用于 feed / sitemap 的绝对 URL（BUILD_SITE_URL） */
  baseUrl: string;
  /** 评论 API 基地址（PUBLIC_API_BASE，默认 "" 即同源） */
  apiBase: string;
  /** 源码 CSS 入口；Vite 构建时打包并改写为 /assets/main-[hash].css */
  cssHref: string;
}

export interface BuiltPage {
  relPath: string;
  html: string;
}

export interface BuildResult {
  pages: BuiltPage[];
  warnings: string[];
}

const TABLE_SORT_SRC = '/src/enhancements/table-sort.ts';
const CODE_TOOLS_SRC = '/src/enhancements/code-tools.ts';
const COMMENTS_SRC = '/src/comments.ts';

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function escapeXml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function shell(opts: {
  title: string;
  siteTitle: string;
  cssHref: string;
  description?: string;
  body: string;
  scripts?: string[];
}): string {
  const desc = opts.description
    ? `\n<meta name="description" content="${escapeHtml(opts.description)}">`
    : '';
  const scripts = (opts.scripts ?? [])
    .map((s) => `<script type="module" src="${s}"></script>`)
    .join('\n');
  const scriptBlock = scripts ? `\n${scripts}` : '';
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(opts.title)}</title>${desc}
<link rel="stylesheet" href="${opts.cssHref}">
<link rel="alternate" type="application/rss+xml" title="${escapeHtml(opts.siteTitle)}" href="/feed.xml">${scriptBlock}
</head>
<body>
${opts.body}
</body>
</html>
`;
}

/** 按发布时间倒序；publishedAt 为空的沉底。 */
export function sortPosts(posts: ContentPost[]): ContentPost[] {
  return [...posts].sort((a, b) =>
    (b.publishedAt ?? '').localeCompare(a.publishedAt ?? ''),
  );
}

function scriptsFor(r: RenderedMarkdown, extra: string[] = []): string[] {
  const s = [...extra];
  if (r.hasTable) s.push(TABLE_SORT_SRC);
  if (r.hasCode) s.push(CODE_TOOLS_SRC);
  return s;
}

function buildFeed(content: SiteContent, baseUrl: string): string {
  const items = sortPosts(content.posts)
    .slice(0, 20)
    .map((p) => {
      const link = `${baseUrl}/posts/${p.slug}/`;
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

function buildSitemap(content: SiteContent, baseUrl: string): string {
  const urls: { loc: string; lastmod?: string }[] = [{ loc: `${baseUrl}/` }];
  const perPage = Math.max(1, content.site.postsPerPage || 10);
  const totalPages = Math.max(1, Math.ceil(content.posts.length / perPage));
  for (let i = 2; i <= totalPages; i++) urls.push({ loc: `${baseUrl}/page/${i}/` });
  for (const p of content.posts) {
    urls.push({ loc: `${baseUrl}/posts/${p.slug}/`, lastmod: p.updatedAt.slice(0, 10) });
  }
  urls.push({ loc: `${baseUrl}/tags/` });
  for (const t of content.tags) urls.push({ loc: `${baseUrl}/tags/${t.slug}/` });
  urls.push({ loc: `${baseUrl}/categories/` });
  for (const c of content.categories) urls.push({ loc: `${baseUrl}/categories/${c.slug}/` });
  urls.push({ loc: `${baseUrl}/archive/` });
  for (const pg of content.pages) {
    urls.push({ loc: `${baseUrl}/pages/${pg.slug}/`, lastmod: pg.updatedAt.slice(0, 10) });
  }
  urls.push({ loc: `${baseUrl}/albums/` });
  for (const a of content.albums) {
    urls.push({ loc: `${baseUrl}/albums/${a.slug}/` });
    for (const ph of a.photos) urls.push({ loc: `${baseUrl}/albums/${a.slug}/${ph.id}/` });
  }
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

export async function buildSite(
  content: SiteContent,
  opts: BuildOptions,
): Promise<BuildResult> {
  const warnings: string[] = [];
  const pages: BuiltPage[] = [];
  const { site } = content;
  const navPages = content.pages;
  const posts = sortPosts(content.posts);

  const add = (
    relPath: string,
    title: string,
    body: string,
    extra?: { description?: string; scripts?: string[] },
  ): void => {
    pages.push({
      relPath,
      html: shell({
        title,
        siteTitle: site.title,
        cssHref: opts.cssHref,
        description: extra?.description,
        body,
        scripts: extra?.scripts,
      }),
    });
  };

  // Markdown 只渲染一次（文章 + 自定义页），顺带收集构建警告
  const renderedPosts = new Map<number, RenderedMarkdown>();
  for (const p of posts) {
    const r = await renderMarkdownFull(p.contentMd);
    renderedPosts.set(p.id, r);
    for (const w of r.warnings) warnings.push(`[posts/${p.slug}] ${w}`);
  }
  const renderedCustom = new Map<number, RenderedMarkdown>();
  for (const pg of content.pages) {
    const r = await renderMarkdownFull(pg.contentMd);
    renderedCustom.set(pg.id, r);
    for (const w of r.warnings) warnings.push(`[pages/${pg.slug}] ${w}`);
  }

  // 首页（含分页，构建期算死）
  const perPage = Math.max(1, site.postsPerPage || 10);
  const totalPages = Math.max(1, Math.ceil(posts.length / perPage));
  for (let i = 1; i <= totalPages; i++) {
    const slice = posts.slice((i - 1) * perPage, i * perPage);
    add(
      i === 1 ? 'index.html' : `page/${i}/index.html`,
      i === 1 ? site.title : `${site.title} · 第 ${i} 页`,
      renderToStaticMarkup(
        <HomePage site={site} navPages={navPages} posts={slice} page={i} totalPages={totalPages} />,
      ),
      { description: site.subtitle || undefined },
    );
  }

  // 文章页
  for (const p of posts) {
    const r = renderedPosts.get(p.id)!;
    add(
      `posts/${p.slug}/index.html`,
      `${p.title} · ${site.title}`,
      renderToStaticMarkup(
        <PostPage site={site} navPages={navPages} post={p} rendered={r} apiBase={opts.apiBase} />,
      ),
      {
        description: p.summary || undefined,
        scripts: scriptsFor(r, p.commentsEnabled ? [COMMENTS_SRC] : []),
      },
    );
  }

  // 标签
  const tagCounts = new Map<string, number>();
  for (const p of posts)
    for (const t of p.tags) tagCounts.set(t.slug, (tagCounts.get(t.slug) ?? 0) + 1);
  add(
    'tags/index.html',
    `标签 · ${site.title}`,
    renderToStaticMarkup(
      <TagIndexPage site={site} navPages={navPages} tags={content.tags} counts={tagCounts} />,
    ),
  );
  for (const t of content.tags) {
    const ps = posts.filter((p) => p.tags.some((x) => x.slug === t.slug));
    add(
      `tags/${t.slug}/index.html`,
      `${t.name} · ${site.title}`,
      renderToStaticMarkup(
        <TagPage site={site} navPages={navPages} tag={t} posts={ps} />,
      ),
    );
  }

  // 分类
  const catCounts = new Map<string, number>();
  for (const p of posts)
    if (p.category) catCounts.set(p.category.slug, (catCounts.get(p.category.slug) ?? 0) + 1);
  add(
    'categories/index.html',
    `分类 · ${site.title}`,
    renderToStaticMarkup(
      <CategoryIndexPage
        site={site}
        navPages={navPages}
        categories={content.categories}
        counts={catCounts}
      />,
    ),
  );
  for (const c of content.categories) {
    const ps = posts.filter((p) => p.category?.slug === c.slug);
    add(
      `categories/${c.slug}/index.html`,
      `${c.name} · ${site.title}`,
      renderToStaticMarkup(
        <CategoryPage site={site} navPages={navPages} category={c} posts={ps} />,
      ),
    );
  }

  // 时间轴归档
  add(
    'archive/index.html',
    `归档 · ${site.title}`,
    renderToStaticMarkup(
      <ArchivePage site={site} navPages={navPages} posts={posts} />,
    ),
  );

  // 自定义导航页
  for (const pg of content.pages) {
    const r = renderedCustom.get(pg.id)!;
    add(
      `pages/${pg.slug}/index.html`,
      `${pg.title} · ${site.title}`,
      renderToStaticMarkup(
        <CustomPage site={site} navPages={navPages} page={pg} rendered={r} />,
      ),
      { description: pg.summary || undefined, scripts: scriptsFor(r) },
    );
  }

  // 相册：索引 / 网格 / 单张大图
  add(
    'albums/index.html',
    `相册 · ${site.title}`,
    renderToStaticMarkup(
      <AlbumIndexPage site={site} navPages={navPages} albums={content.albums} />,
    ),
  );
  for (const a of content.albums) {
    add(
      `albums/${a.slug}/index.html`,
      `${a.name} · ${site.title}`,
      renderToStaticMarkup(
        <AlbumPage site={site} navPages={navPages} album={a} />,
      ),
      { description: a.description || undefined },
    );
    const photos = [...a.photos].sort(
      (x, y) => x.sortOrder - y.sortOrder || x.id - y.id,
    );
    photos.forEach((ph, i) => {
      add(
        `albums/${a.slug}/${ph.id}/index.html`,
        `${ph.caption || `照片 ${ph.id}`} · ${a.name} · ${site.title}`,
        renderToStaticMarkup(
          <PhotoPage
            site={site}
            navPages={navPages}
            album={a}
            photo={ph}
            prev={i > 0 ? photos[i - 1] : null}
            next={i < photos.length - 1 ? photos[i + 1] : null}
          />,
        ),
      );
    });
  }

  // feed.xml / sitemap.xml（纯静态，不走 Vite，直接由 fixup 搬运到 dist）
  pages.push({ relPath: 'feed.xml', html: buildFeed(content, opts.baseUrl) });
  pages.push({ relPath: 'sitemap.xml', html: buildSitemap(content, opts.baseUrl) });

  return { pages, warnings };
}
