/**
 * content.json 的类型定义与加载。
 *
 * content.json 由 Rust 的 `monoblog-export` 在构建时生成（`npm run export`），
 * 不要手写、不要提交（见 web/.gitignore）。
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
  /** Markdown 原文。渲染发生在构建时（lib/markdown.ts），这里永远是原文。 */
  contentMd: string;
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
  /** Markdown 原文，构建时渲染。 */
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
  return typeof v === 'object' && v !== null;
}

export function parseContent(json: string): SiteContent {
  const data = JSON.parse(json) as SiteContent;
  if (data.version !== CONTENT_VERSION || !Array.isArray(data.posts)) {
    throw new Error(
      `unsupported content.json version (got ${data.version}, want ${CONTENT_VERSION}); ` +
        `re-run \`npm run export\``,
    );
  }
  if (!isRecord(data.site) || typeof data.site.title !== 'string') {
    throw new Error('content.json v2 requires a `site` object; re-run `npm run export`');
  }
  for (const key of ['pages', 'categories', 'tags', 'albums'] as const) {
    if (!Array.isArray(data[key])) {
      throw new Error(`content.json v2 requires \`${key}\` to be an array; re-run \`npm run export\``);
    }
  }
  return data;
}
