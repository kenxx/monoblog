import { createHash } from 'node:crypto';
import { JSDOM } from 'jsdom';
import type { ArticleImage } from '../src/lib/article-images.js';
import { collectArticleImageSources } from '../src/lib/collect-article-images.js';
import type { ContentPost } from '../src/lib/content.js';

/** Node 发布器复用浏览器相同的提取规则，只负责 inert DOM 与稳定图片 ID。 */
export function collectArticleImages(posts: ContentPost[]): ArticleImage[] {
  return collectArticleImageSources(posts, (html) => JSDOM.fragment(html)).map((image) => ({
    ...image,
    id: createHash('sha256').update(image.url).digest('hex'),
  }));
}
