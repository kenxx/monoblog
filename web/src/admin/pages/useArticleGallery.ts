import { useCallback, useEffect, useRef, useState } from 'react';
import { adminApi } from '../api/client';
import type { ArticleGalleryDto } from '../api/client';
import { collectArticleImageSources } from '../../lib/collect-article-images';
import type { ArticleImage } from '../../lib/article-images';
import { DEFAULT_ARTICLE_GALLERY_NAME, DEFAULT_ARTICLE_GALLERY_DESCRIPTION } from '../../lib/article-images';

export type GalleryMetadata = Omit<ArticleGalleryDto, 'posts'>;
export type GalleryImage = Omit<ArticleImage, 'id'>;

/** 使用与公开站相同的语法提取；template 内容不接入文档，也不执行 HTML。 */
export function galleryImages(posts: ArticleGalleryDto['posts']): GalleryImage[] {
  return collectArticleImageSources(
    posts.map((post) => ({
      id: post.id,
      slug: post.slug,
      title: post.title,
      contentMd: post.content_md,
      coverUrl: post.cover_url,
      publishedAt: post.published_at,
    })),
    (html) => {
      const template = document.createElement('template');
      template.innerHTML = html;
      return template.content;
    },
  );
}

export function useArticleGallery() {
  const [metadata, setMetadata] = useState<GalleryMetadata>({
    name: DEFAULT_ARTICLE_GALLERY_NAME,
    description: DEFAULT_ARTICLE_GALLERY_DESCRIPTION,
    enabled: false,
  });
  const [images, setImages] = useState<GalleryImage[]>([]);
  const [loading, setLoading] = useState(true);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState('');
  const requests = useRef(0);
  const load = useCallback(async () => {
    const request = ++requests.current;
    setLoading(true);
    setError('');
    try {
      const result = await adminApi.getArticleGallery();
      if (request !== requests.current) return;
      setMetadata({ name: result.name, description: result.description, enabled: result.enabled });
      setImages(galleryImages(result.posts));
      setLoaded(true);
    } catch (error) {
      if (request === requests.current) {
        setLoaded(false);
        setImages([]);
        setError(
          error instanceof Error && 'status' in error && error.status === 404
            ? '文章相册接口尚未加载，请重启更新后的 API。'
            : error instanceof Error
              ? error.message
              : '文章相册加载失败',
        );
      }
    } finally {
      if (request === requests.current) setLoading(false);
    }
  }, []);
  useEffect(() => {
    void load();
    return () => {
      ++requests.current;
    };
  }, [load]);
  return { metadata, images, loading, loaded, error, load, setMetadata };
}
