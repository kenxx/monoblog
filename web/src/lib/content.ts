/**
 * 发布内容快照的类型定义与校验。
 *
 * Rust 发布器读取 SQLite 快照后通过 stdin 提供 JSON；独立 monoblog-export
 * 工具也可导出同一格式。内容不会写入前端源码。
 * JSON 字段为 camelCase（Rust 侧 #[serde(rename_all = "camelCase")]）。
 *
 * v2（EXPORT_VERSION=2）：新增 site（站点信息）、pages（自定义导航页）、
 * albums（相册）；post 新增 commentsEnabled。
 */

export interface ContentTag {
  id: number;
  name: string;
  slug: string;
}

export interface ContentCategory {
  id: number;
  name: string;
  slug: string;
  description: string;
}

export interface ContentPost {
  id: number;
  slug: string;
  title: string;
  summary: string;
  /** Markdown 原文。渲染发生在发布时（lib/markdown.ts），这里永远是原文。 */
  contentMd: string;
  /** 独立文章封面；旧版快照可省略。 */
  coverUrl?: string | null;
  category: ContentCategory | null;
  tags: ContentTag[];
  publishedAt: string | null;
  updatedAt: string;
  commentsEnabled: boolean;
}

export interface ContentPage {
  id: number;
  slug: string;
  title: string;
  summary: string;
  /** Markdown 原文，发布时渲染。 */
  contentMd: string;
  navOrder: number;
  updatedAt: string;
}

export interface ContentPhoto {
  id: number;
  url: string;
  thumbUrl: string;
  caption: string;
  takenAt: string | null;
  sortOrder: number;
  /** 旧快照缺省为 image；url / thumbUrl 始终是图片或视频封面。 */
  mediaType?: 'image' | 'live_photo' | 'video';
  originalUrl?: string;
  videoUrl?: string;
  motionOriginalUrl?: string;
  durationMs?: number | null;
}

export interface ContentAlbum {
  id: number;
  slug: string;
  name: string;
  description: string;
  coverUrl: string | null;
  photoCount: number;
  photos: ContentPhoto[];
}

export interface SiteInfo {
  title: string;
  subtitle: string;
  cdnUrl: string;
  postsPerPage: number;
  commentsDefault: boolean;
  /** 文章相册默认隐藏；旧快照省略时也不公开。 */
  articleGalleryEnabled?: boolean;
  articleGalleryName?: string;
  articleGalleryDescription?: string;
}

export interface SiteContent {
  version: number;
  generatedAt: string;
  site: SiteInfo;
  posts: ContentPost[];
  pages: ContentPage[];
  categories: ContentCategory[];
  tags: ContentTag[];
  albums: ContentAlbum[];
}

/** 导出文档版本号（与 Rust 侧 EXPORT_VERSION 对齐）。 */
export const CONTENT_VERSION = 2;

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** 在写出发布文件前校验路径、分页和必需字段，错误包含具体的内容位置。 */
export function validateContent(value: unknown): asserts value is SiteContent {
  const fail = (path: string): never => {
    throw new Error(`invalid content.json at ${path}`);
  };
  const record = (v: unknown, path: string): Record<string, unknown> => (isRecord(v) ? v : fail(path));
  const strings = (v: Record<string, unknown>, keys: string[], path: string): void => {
    for (const key of keys) if (typeof v[key] !== 'string') fail(`${path}.${key}`);
  };
  const integer = (v: unknown, path: string, min: number): void => {
    if (typeof v !== 'number' || !Number.isSafeInteger(v) || v < min) fail(path);
  };
  const date = (v: unknown, path: string, nullable = false): void => {
    if (nullable && v === null) return;
    if (typeof v !== 'string' || !Number.isFinite(Date.parse(v))) fail(path);
  };
  const mediaUrl = (v: unknown, path: string): void => {
    if (typeof v !== 'string') fail(path);
    if (v === '') return;
    try {
      const source = v as string;
      const decoded = decodeURIComponent(source);
      if (
        // oxlint-disable-next-line no-control-regex -- 发布前拒绝媒体 URL 中已解码的控制字符。
        /[\\\u0000-\u001f\u007f-\u009f]/.test(decoded) ||
        source !== source.trim() ||
        decoded.startsWith('//') ||
        (!source.startsWith('/') && !/^https?:\/\//i.test(source))
      )
        fail(path);
      const url = new URL(source, 'https://album-media.invalid');
      if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) fail(path);
    } catch {
      fail(path);
    }
  };
  const rows = (v: unknown, path: string, slugged = false): Record<string, unknown>[] => {
    if (!Array.isArray(v)) return fail(path);
    const ids = new Set<number>();
    const slugs = new Set<string>();
    return v.map((item, index) => {
      const p = `${path}[${index}]`;
      const row = record(item, p);
      integer(row.id, `${p}.id`, 1);
      if (ids.has(row.id as number)) fail(`${p}.id (duplicate)`);
      ids.add(row.id as number);
      if (slugged) {
        const slug = row.slug;
        // 与 Rust valid_slug 对齐，阻止 ../、路径分隔符和重复输出覆盖。
        if (typeof slug !== 'string' || slug.length > 200 || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug))
          fail(`${p}.slug`);
        if (slugs.has(slug as string)) fail(`${p}.slug (duplicate)`);
        slugs.add(slug as string);
      }
      return row;
    });
  };
  const data = record(value, 'root');
  if (data.version !== CONTENT_VERSION || !Array.isArray(data.posts)) {
    throw new Error(`unsupported content.json version (got ${data.version}, want ${CONTENT_VERSION})`);
  }
  if (!isRecord(data.site) || typeof data.site.title !== 'string') {
    throw new Error('content.json v2 requires a `site` object');
  }
  for (const key of ['pages', 'categories', 'tags', 'albums'] as const) {
    if (!Array.isArray(data[key])) {
      throw new Error(`content.json v2 requires \`${key}\` to be an array`);
    }
  }
  date(data.generatedAt, 'generatedAt');
  const site = record(data.site, 'site');
  strings(site, ['title', 'subtitle', 'cdnUrl'], 'site');
  integer(site.postsPerPage, 'site.postsPerPage', 1);
  if (typeof site.commentsDefault !== 'boolean') fail('site.commentsDefault');
  if (site.articleGalleryEnabled !== undefined && typeof site.articleGalleryEnabled !== 'boolean') {
    fail('site.articleGalleryEnabled');
  }
  for (const key of ['articleGalleryName', 'articleGalleryDescription']) {
    if (site[key] !== undefined && typeof site[key] !== 'string') fail(`site.${key}`);
  }
  for (const key of ['posts', 'pages'] as const) {
    rows(data[key], key, true).forEach((row, i) => {
      const path = `${key}[${i}]`;
      strings(row, ['title', 'summary', 'contentMd'], path);
      date(row.updatedAt, `${path}.updatedAt`);
      if (key === 'posts') {
        if (row.coverUrl !== undefined && row.coverUrl !== null && typeof row.coverUrl !== 'string') {
          fail(`${path}.coverUrl`);
        }
        date(row.publishedAt, `${path}.publishedAt`, true);
        if (typeof row.commentsEnabled !== 'boolean') fail(`${path}.commentsEnabled`);
        if (row.category !== null) {
          const category = record(row.category, `${path}.category`);
          strings(category, ['name', 'slug', 'description'], `${path}.category`);
        }
        rows(row.tags, `${path}.tags`, true).forEach((t) => strings(t, ['name'], `${path}.tags`));
      } else integer(row.navOrder, `${path}.navOrder`, 0);
    });
  }
  for (const key of ['categories', 'tags'] as const) {
    rows(data[key], key, true).forEach((row, i) =>
      strings(row, key === 'categories' ? ['name', 'description'] : ['name'], `${key}[${i}]`),
    );
  }
  rows(data.albums, 'albums', true).forEach((album, i) => {
    const path = `albums[${i}]`;
    strings(album, ['name', 'description'], path);
    if (album.coverUrl !== null && typeof album.coverUrl !== 'string') fail(`${path}.coverUrl`);
    integer(album.photoCount, `${path}.photoCount`, 0);
    rows(album.photos, `${path}.photos`).forEach((photo, j) => {
      const p = `${path}.photos[${j}]`;
      strings(photo, ['url', 'thumbUrl', 'caption'], p);
      date(photo.takenAt, `${p}.takenAt`, true);
      integer(photo.sortOrder, `${p}.sortOrder`, 0);
      if (photo.mediaType !== undefined && !['image', 'live_photo', 'video'].includes(photo.mediaType as string)) {
        fail(`${p}.mediaType`);
      }
      for (const key of ['originalUrl', 'videoUrl', 'motionOriginalUrl']) {
        if (photo[key] !== undefined) mediaUrl(photo[key], `${p}.${key}`);
      }
      if (photo.mediaType === 'video' || photo.mediaType === 'live_photo') {
        if (!photo.videoUrl) fail(`${p}.videoUrl`);
      }
      if (photo.durationMs !== undefined && photo.durationMs !== null) integer(photo.durationMs, `${p}.durationMs`, 0);
    });
  });
}

export function parseContent(json: string): SiteContent {
  const data: unknown = JSON.parse(json);
  validateContent(data);
  return data;
}
