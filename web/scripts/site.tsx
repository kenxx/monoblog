/**
 * 预渲染的页面装配逻辑（可被测试直接 import）。
 *
 * planSite 提供页面依赖与懒渲染函数，buildSite 是全量渲染包装器，覆盖公开站全部页面：
 * 首页（含分页）、文章页、标签（索引 / 详情）、分类（索引 / 详情）、
 * 时间轴归档、自定义导航页、相册（索引 / 网格 / 单张大图）、feed.xml、sitemap.xml。
 *
 * 渐进增强脚本按需注入。所有资源 URL 来自代码部署时生成的 Vite manifest，
 * 内容发布直接生成最终 HTML，不再经过 Vite。
 */
import { renderToStaticMarkup } from 'react-dom/server';
import { shell, type ArticleMetadata } from './page-shell.js';
import { relatedPostsFor } from './related-posts.js';
import type { SiteAssets } from './assets.js';
import type { ContentPost, SiteContent } from '../src/lib/content.js';
import { validateContent } from '../src/lib/content.js';
import { renderMarkdownFull, type RenderedMarkdown } from '../src/lib/markdown.js';
import { AlbumIndexPage, AlbumPage, PhotoPage } from '../src/pages/AlbumPages.js';
import { ArticleImageIndexPage, ArticleImagePage } from '../src/pages/ArticleImagePages.js';
import { articleGalleryInfo, articleImageHref, type ArticleImage } from '../src/lib/article-images.js';
import { collectArticleImages } from './article-images.js';
import { albumDetailPhoto } from './album-projection.js';
import { publicPhotoLocation } from '../src/lib/photo-inspector/location-registry.js';
import {
  galleryCover,
  galleryHeroCover,
  galleryIndexCover,
  galleryPhotoProjection,
  orderedAlbumPhotos,
  recentGalleryPhotos,
} from '../src/lib/gallery.js';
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
  /** 已编译 CSS / JS 的公开 URL（Vite manifest）。 */
  assets: SiteAssets;
}

export interface BuiltPage {
  relPath: string;
  html: string;
}

export interface BuildResult {
  pages: BuiltPage[];
  warnings: string[];
}

/** input 只包含该产物实际读取的数据；发布缓存可在 Markdown / React 前判断命中。 */
export interface PlannedPage {
  relPath: string;
  input: unknown;
  render: () => Promise<{ html: string; warnings: string[] }>;
}

function escapeXml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/** 按发布时间倒序；publishedAt 为空的沉底。 */
export function sortPosts(posts: ContentPost[]): ContentPost[] {
  return [...posts].sort((a, b) => (b.publishedAt ?? '').localeCompare(a.publishedAt ?? ''));
}

function scriptsFor(r: RenderedMarkdown, assets: SiteAssets, extra: string[] = []): string[] {
  const s = [...extra];
  if (r.hasTable) s.push(assets.tableSort);
  if (r.hasCode) s.push(assets.codeTools);
  return s;
}

function buildFeed(content: SiteContent, baseUrl: string): string {
  const items = sortPosts(content.posts)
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

interface SitemapUrl {
  loc: string;
  lastmod?: string;
}

function sitemapUrls(content: SiteContent, baseUrl: string, articleImages: ArticleImage[]): SitemapUrl[] {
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
  if (content.site.articleGalleryEnabled === true) {
    urls.push({ loc: `${baseUrl}/article-images/` });
    const postDates = new Map(content.posts.map((post) => [post.id, post.updatedAt.slice(0, 10)]));
    for (const image of articleImages) {
      urls.push({ loc: `${baseUrl}${articleImageHref(image)}`, lastmod: postDates.get(image.postId) });
    }
  }
  for (const a of content.albums) {
    urls.push({ loc: `${baseUrl}/albums/${a.slug}/` });
    for (const ph of a.photos) urls.push({ loc: `${baseUrl}/albums/${a.slug}/${ph.id}/` });
  }
  return urls;
}

function buildSitemap(urls: SitemapUrl[]): string {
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

/** 按组件实际读取的字段创建计划；生成计划不会渲染 Markdown 或 React。 */
export function planSite(
  content: SiteContent,
  opts: BuildOptions,
  markdown: (source: string) => Promise<RenderedMarkdown> = renderMarkdownFull,
): PlannedPage[] {
  validateContent(content);
  const base = new URL(opts.baseUrl);
  if (
    !['http:', 'https:'].includes(base.protocol) ||
    base.username ||
    base.password ||
    base.search ||
    base.hash ||
    base.pathname.replace(/\//g, '')
  ) {
    throw new Error('BUILD_SITE_URL must be an HTTP(S) origin without credentials, path, query or fragment');
  }
  opts = { ...opts, baseUrl: base.href.replace(/\/+$/, '') };
  const plans: PlannedPage[] = [];
  const { site } = content;
  const navPages = content.pages;
  const posts = sortPosts(content.posts);
  const articleImages = site.articleGalleryEnabled === true ? collectArticleImages(posts) : [];
  const shared = {
    site: { title: site.title, subtitle: site.subtitle },
    nav: [...navPages]
      .sort((a, b) => a.navOrder - b.navOrder)
      .map(({ id, slug, title, navOrder }) => ({ id, slug, title, navOrder })),
    assets: opts.assets,
    baseUrl: opts.baseUrl,
  };

  const add = (
    relPath: string,
    title: string,
    input: unknown,
    render: () => Promise<{ body: string; description?: string; scripts?: string[]; warnings?: string[] }>,
    article?: ArticleMetadata,
  ): void => {
    plans.push({
      relPath,
      input: { shared, page: input, article },
      render: async () => {
        const result = await render();
        return {
          html: shell({
            title,
            canonical: `${opts.baseUrl}/${relPath.replace(/index\.html$/, '')}`,
            article,
            siteTitle: site.title,
            styles: opts.assets.styles,
            description: result.description,
            body: result.body,
            scripts: result.scripts,
          }),
          warnings: result.warnings ?? [],
        };
      },
    });
  };
  const postLine = ({ slug, title, publishedAt }: ContentPost) => ({ slug, title, publishedAt });

  // 每页只依赖当前文章摘要，以及决定分页导航的页数。
  const perPage = Math.max(1, site.postsPerPage || 10);
  const totalPages = Math.max(1, Math.ceil(posts.length / perPage));
  for (let i = 1; i <= totalPages; i++) {
    const slice = posts.slice((i - 1) * perPage, i * perPage);
    const featured = i === 1 ? slice.find((p) => p.coverUrl) : undefined;
    add(
      i === 1 ? 'index.html' : `page/${i}/index.html`,
      i === 1 ? site.title : `${site.title} · 第 ${i} 页`,
      {
        page: i,
        totalPages,
        featured: featured ? { id: featured.id, coverUrl: featured.coverUrl } : null,
        posts: slice.map((p) => ({ ...postLine(p), summary: p.summary, categoryName: p.category?.name ?? null })),
      },
      async () => ({
        body: renderToStaticMarkup(
          <HomePage
            site={site}
            navPages={navPages}
            posts={slice}
            featured={featured}
            page={i}
            totalPages={totalPages}
          />,
        ),
        description: site.subtitle || undefined,
      }),
    );
  }

  const relatedPosts = relatedPostsFor(posts);
  for (const p of posts) {
    const related = relatedPosts(p);
    add(
      `posts/${p.slug}/index.html`,
      `${p.title} · ${site.title}`,
      {
        ...postLine(p),
        summary: p.summary,
        contentMd: p.contentMd,
        coverUrl: p.coverUrl ?? null,
        category: p.category ? { name: p.category.name, slug: p.category.slug } : null,
        tags: p.tags.map(({ name, slug }) => ({ name, slug })),
        related,
        commentsEnabled: p.commentsEnabled,
        apiBase: p.commentsEnabled ? opts.apiBase : null,
      },
      async () => {
        const r = await markdown(p.contentMd);
        return {
          body: renderToStaticMarkup(
            <PostPage site={site} navPages={navPages} post={p} related={related} rendered={r} apiBase={opts.apiBase} />,
          ),
          description: p.summary || undefined,
          scripts: scriptsFor(r, opts.assets, p.commentsEnabled ? [opts.assets.comments] : []),
          warnings: r.warnings.map((w) => `[posts/${p.slug}] ${w}`),
        };
      },
      { headline: p.title, publishedAt: p.publishedAt, updatedAt: p.updatedAt, coverUrl: p.coverUrl ?? null },
    );
  }

  const tagCounts = new Map<string, number>();
  for (const p of posts) for (const t of p.tags) tagCounts.set(t.slug, (tagCounts.get(t.slug) ?? 0) + 1);
  add(
    'tags/index.html',
    `标签 · ${site.title}`,
    content.tags.map(({ slug, name }) => ({ slug, name, count: tagCounts.get(slug) ?? 0 })),
    async () => ({
      body: renderToStaticMarkup(
        <TagIndexPage site={site} navPages={navPages} tags={content.tags} counts={tagCounts} />,
      ),
    }),
  );
  for (const t of content.tags) {
    const ps = posts.filter((p) => p.tags.some((x) => x.slug === t.slug));
    add(
      `tags/${t.slug}/index.html`,
      `${t.name} · ${site.title}`,
      { tag: { slug: t.slug, name: t.name }, posts: ps.map(postLine) },
      async () => ({ body: renderToStaticMarkup(<TagPage site={site} navPages={navPages} tag={t} posts={ps} />) }),
    );
  }

  const catCounts = new Map<string, number>();
  for (const p of posts) if (p.category) catCounts.set(p.category.slug, (catCounts.get(p.category.slug) ?? 0) + 1);
  add(
    'categories/index.html',
    `分类 · ${site.title}`,
    content.categories.map(({ slug, name, description }) => ({
      slug,
      name,
      description,
      count: catCounts.get(slug) ?? 0,
    })),
    async () => ({
      body: renderToStaticMarkup(
        <CategoryIndexPage site={site} navPages={navPages} categories={content.categories} counts={catCounts} />,
      ),
    }),
  );
  for (const c of content.categories) {
    const ps = posts.filter((p) => p.category?.slug === c.slug);
    add(
      `categories/${c.slug}/index.html`,
      `${c.name} · ${site.title}`,
      { category: { slug: c.slug, name: c.name, description: c.description }, posts: ps.map(postLine) },
      async () => ({
        body: renderToStaticMarkup(<CategoryPage site={site} navPages={navPages} category={c} posts={ps} />),
      }),
    );
  }

  add(
    'archive/index.html',
    `归档 · ${site.title}`,
    posts.map((p) => ({ ...postLine(p), fallbackYearMonth: p.publishedAt ? null : p.updatedAt.slice(0, 7) })),
    async () => ({ body: renderToStaticMarkup(<ArchivePage site={site} navPages={navPages} posts={posts} />) }),
  );

  for (const pg of content.pages) {
    add(
      `pages/${pg.slug}/index.html`,
      `${pg.title} · ${site.title}`,
      { slug: pg.slug, title: pg.title, summary: pg.summary, contentMd: pg.contentMd },
      async () => {
        const r = await markdown(pg.contentMd);
        return {
          body: renderToStaticMarkup(<CustomPage site={site} navPages={navPages} page={pg} rendered={r} />),
          description: pg.summary || undefined,
          scripts: scriptsFor(r, opts.assets),
          warnings: r.warnings.map((w) => `[pages/${pg.slug}] ${w}`),
        };
      },
    );
  }

  const articleAlbum = { count: articleImages.length, coverUrl: articleImages[0]?.url ?? null };
  const gallery = articleGalleryInfo(site);
  const recentPhotos = recentGalleryPhotos(content.albums);
  add(
    'albums/index.html',
    `相册 · ${site.title}`,
    {
      albums: content.albums.map((a) => ({
        slug: a.slug,
        name: a.name,
        description: a.description,
        photoCount: a.photoCount,
        cover: galleryCover(a),
      })),
      articleAlbum,
      hero: galleryIndexCover(content.albums, articleAlbum.coverUrl),
      recent: recentPhotos.map(galleryPhotoProjection),
      gallery: articleImages.length > 0 ? gallery : null,
    },
    async () => ({
      body: renderToStaticMarkup(
        <AlbumIndexPage site={site} navPages={navPages} albums={content.albums} articleImages={articleAlbum} />,
      ),
      scripts: recentPhotos.length ? [opts.assets.galleryViewer] : [],
    }),
  );
  if (site.articleGalleryEnabled === true) {
    add(
      'article-images/index.html',
      `${gallery.name} · ${site.title}`,
      { gallery, images: articleImages },
      async () => ({
        body: renderToStaticMarkup(<ArticleImageIndexPage site={site} navPages={navPages} images={articleImages} />),
        description: gallery.description || undefined,
      }),
    );
    articleImages.forEach((image, index) => {
      const prev = articleImages[index - 1] ?? null;
      const next = articleImages[index + 1] ?? null;
      add(
        `${articleImageHref(image).slice(1)}index.html`,
        `${image.alt || image.postTitle} · ${gallery.name} · ${site.title}`,
        {
          galleryName: gallery.name,
          description: image.alt || gallery.description || null,
          image,
          prev: prev ? articleImageHref(prev) : null,
          next: next ? articleImageHref(next) : null,
        },
        async () => ({
          body: renderToStaticMarkup(
            <ArticleImagePage site={site} navPages={navPages} image={image} prev={prev} next={next} />,
          ),
          description: image.alt || gallery.description || undefined,
        }),
      );
    });
  }
  for (const a of content.albums) {
    const ordered = orderedAlbumPhotos(a);
    const photos = ordered.map(({ photo }) => photo);
    add(
      `albums/${a.slug}/index.html`,
      `${a.name} · ${site.title}`,
      {
        slug: a.slug,
        name: a.name,
        description: a.description,
        cover: galleryHeroCover(a),
        count: a.photoCount,
        photos: ordered.map(galleryPhotoProjection),
      },
      async () => ({
        body: renderToStaticMarkup(<AlbumPage site={site} navPages={navPages} album={a} />),
        scripts: photos.length ? [opts.assets.galleryViewer] : [],
        description: a.description || undefined,
      }),
    );
    photos.forEach((ph, i) => {
      const prev = i > 0 ? photos[i - 1] : null;
      const next = i < photos.length - 1 ? photos[i + 1] : null;
      add(
        `albums/${a.slug}/${ph.id}/index.html`,
        `${ph.caption || `照片 ${ph.id}`} · ${a.name} · ${site.title}`,
        {
          album: { slug: a.slug, name: a.name },
          photo: albumDetailPhoto(ph),
          location: publicPhotoLocation(a.slug, ph.id),
          prev: prev?.id ?? null,
          next: next?.id ?? null,
        },
        async () => ({
          body: renderToStaticMarkup(
            <PhotoPage site={site} navPages={navPages} album={a} photo={ph} prev={prev} next={next} />,
          ),
          scripts: [opts.assets.galleryViewer],
        }),
      );
    });
  }

  // generatedAt 只在 RSS 内容真正变化时参与渲染；缓存命中保留原 lastBuildDate。
  plans.push({
    relPath: 'feed.xml',
    input: {
      site: { title: site.title, subtitle: site.subtitle },
      baseUrl: opts.baseUrl,
      posts: posts.slice(0, 20).map((p) => ({ ...postLine(p), summary: p.summary })),
    },
    render: async () => ({ html: buildFeed(content, opts.baseUrl), warnings: [] }),
  });
  const urls = sitemapUrls(content, opts.baseUrl, articleImages);
  plans.push({ relPath: 'sitemap.xml', input: urls, render: async () => ({ html: buildSitemap(urls), warnings: [] }) });
  return plans;
}

/** 保留全量构建 API，测试或无缓存调用者可直接渲染所有计划。 */
export async function buildSite(content: SiteContent, opts: BuildOptions): Promise<BuildResult> {
  const pages: BuiltPage[] = [];
  const warnings: string[] = [];
  for (const plan of planSite(content, opts)) {
    const rendered = await plan.render();
    pages.push({ relPath: plan.relPath, html: rendered.html });
    warnings.push(...rendered.warnings);
  }
  return { pages, warnings };
}
