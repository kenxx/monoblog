/**
 * content.json 的类型定义与加载。
 *
 * content.json 由 Rust 的 `monoblog-export` 在构建时生成（`npm run export`），
 * 不要手写、不要提交（见 web/.gitignore）。
 * JSON 字段为 camelCase（Rust 侧 #[serde(rename_all = "camelCase")]）。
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
}

export interface SiteContent {
  version: number;
  generatedAt: string;
  posts: ContentPost[];
  categories: ContentCategory[];
  tags: ContentTag[];
}

/** 导出文档版本号（与 Rust 侧 EXPORT_VERSION 对齐）。 */
export const CONTENT_VERSION = 1;

export function parseContent(json: string): SiteContent {
  const data = JSON.parse(json) as SiteContent;
  if (data.version !== CONTENT_VERSION || !Array.isArray(data.posts)) {
    throw new Error(
      `unsupported content.json version (got ${data.version}, want ${CONTENT_VERSION}); ` +
        `re-run \`npm run export\``,
    );
  }
  return data;
}
