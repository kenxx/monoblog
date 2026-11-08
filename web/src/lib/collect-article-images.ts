import rehypeStringify from 'rehype-stringify';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import remarkParse from 'remark-parse';
import remarkRehype from 'remark-rehype';
import { unified } from 'unified';
import type { ArticleImage } from './article-images.js';
import type { ContentPost } from './content.js';
import { remarkColor } from './markdown-color.js';
import { remarkHighlight } from './markdown-highlight.js';
import { readMetadata } from './markdown-metadata.js';

// 只转换语法；不渲染 Mermaid、不高亮、不加载图片，也不执行作者 HTML。
// remark 负责引用式图片、转义与代码块，DOM 负责 HTML img 属性和实体。
const parser = unified()
  .use(remarkParse)
  .use(remarkGfm)
  .use(remarkMath)
  .use(remarkHighlight)
  .use(remarkColor)
  .use(remarkRehype, { allowDangerousHtml: true })
  .use(rehypeStringify, { allowDangerousHtml: true });

// HTML 解析会将 NUL 替换为 U+FFFD，该替代字符也不能成为图片地址。
// oxlint-disable-next-line no-control-regex -- 图片地址必须拒绝控制字符，避免浏览器规范化绕过过滤。
const INVALID_URL_CHARACTERS = /[\\\u0000-\u001f\u007f-\u009f\ufffd]/;
const NON_IMAGE_CONTEXT = 'pre, code, svg, script, style, template, textarea, noscript';

/** 本地相对链接沿用原文章的基准，而不是相册页面的地址。 */
function imageUrl(source: string, postSlug: string): string | null {
  if (INVALID_URL_CHARACTERS.test(source)) return null;
  const value = source.trim();
  if (!value || value.startsWith('//') || value.startsWith('#')) return null;
  try {
    // remark 会将反斜杠和控制字符编码，不能让编码绕过同一过滤规则。
    const decoded = decodeURIComponent(value);
    if (INVALID_URL_CHARACTERS.test(decoded) || decoded.startsWith('//')) return null;
    const absolute = /^[a-z][a-z0-9+.-]*:/i.test(value);
    if (absolute && !/^https?:\/\//i.test(value)) return null;
    const base = new URL(`/posts/${encodeURIComponent(postSlug)}/`, 'https://article-images.invalid');
    const url = new URL(value, base);
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) return null;
    return absolute ? url.href : `${url.pathname}${url.search}${url.hash}`;
  } catch {
    return null;
  }
}

/**
 * 输入顺序即发布时间顺序；每篇封面优先，正文按出现顺序，同文同 URL 去重。
 * parseHtml 必须使用 inert fragment（浏览器 template.content 或 JSDOM.fragment），
 * 不把作者 HTML 挂入活动文档。环境负责生成 URL 的 SHA-256 ID。
 */
export function collectArticleImageSources(
  posts: Pick<ContentPost, 'id' | 'slug' | 'title' | 'contentMd' | 'coverUrl' | 'publishedAt'>[],
  parseHtml: (html: string) => ParentNode,
): Omit<ArticleImage, 'id'>[] {
  const result: Omit<ArticleImage, 'id'>[] = [];
  for (const post of posts) {
    const seen = new Map<string, Omit<ArticleImage, 'id'>>();
    const coverUrl = imageUrl(post.coverUrl ?? '', post.slug);
    let coverCaptionSet = false;
    const add = (url: string, alt: string) => {
      const image: Omit<ArticleImage, 'id'> = {
        url,
        alt,
        postId: post.id,
        postSlug: post.slug,
        postTitle: post.title,
        publishedAt: post.publishedAt,
      };
      seen.set(url, image);
      result.push(image);
    };
    if (coverUrl) add(coverUrl, `${post.title}的封面`);
    const metadata = readMetadata(post.contentMd);
    if (metadata.error) throw new Error(metadata.error);
    const fragment = parseHtml(String(parser.processSync(metadata.body)));
    for (const element of fragment.querySelectorAll('img')) {
      if (element.namespaceURI !== 'http://www.w3.org/1999/xhtml' || element.closest(NON_IMAGE_CONTEXT)) continue;
      const url = imageUrl(element.getAttribute('src') ?? '', post.slug);
      if (!url) continue;
      const alt = (element.getAttribute('alt') ?? '').trim() || (element.getAttribute('title') ?? '').trim();
      const existing = seen.get(url);
      if (existing) {
        // 封面保持第一张；首次正文说明比自动生成的封面说明更具体。
        if (url === coverUrl && alt && !coverCaptionSet) {
          existing.alt = alt;
          coverCaptionSet = true;
        }
        continue;
      }
      add(url, alt);
    }
  }
  return result;
}
