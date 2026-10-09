import type { SiteInfo } from './content';

export const DEFAULT_ARTICLE_GALLERY_NAME = '文章相册';
export const DEFAULT_ARTICLE_GALLERY_DESCRIPTION = '自动收集已发布文章的封面与正文图片，点击图片可阅读原文。';

/** 旧内容快照使用默认元信息；显式空说明保留为空。 */
export function articleGalleryInfo(site: Pick<SiteInfo, 'articleGalleryName' | 'articleGalleryDescription'>): {
  name: string;
  description: string;
} {
  return {
    name: site.articleGalleryName ?? DEFAULT_ARTICLE_GALLERY_NAME,
    description: site.articleGalleryDescription ?? DEFAULT_ARTICLE_GALLERY_DESCRIPTION,
  };
}

/** 从已发布文章派生的图片；同一文件在不同文章中保留各自的来源。 */
export interface ArticleImage {
  /** 规范图片 URL 的完整 SHA-256 hex；照片路由同时包含文章 ID。 */
  id: string;
  url: string;
  alt: string;
  postId: number;
  postSlug: string;
  postTitle: string;
  publishedAt: string | null;
}

export function articleImageHref(image: ArticleImage): string {
  return `/article-images/${image.postId}/${encodeURIComponent(image.id)}/`;
}
