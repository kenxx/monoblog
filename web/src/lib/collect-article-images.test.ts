// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { collectArticleImageSources } from './collect-article-images';
import type { ContentPost } from './content';

type ImagePost = Pick<ContentPost, 'id' | 'slug' | 'title' | 'contentMd' | 'coverUrl' | 'publishedAt'>;

function post(contentMd: string, patch: Partial<ImagePost> = {}): ImagePost {
  return { id: 7, slug: 'travel', title: '旅行', contentMd, publishedAt: '2026-10-04T00:00:00Z', ...patch };
}

function parseHtml(html: string): ParentNode {
  const template = document.createElement('template');
  template.innerHTML = html;
  return template.content;
}

describe('浏览器共享文章图片提取', () => {
  it('只需公开文章的最小字段，封面优先、同文去重，跨文章保留独立来源', () => {
    const posts = [
      post('![说明](HTTPS://EXAMPLE.test:443/a/../cover.jpg)\n\n![正文](../shared.jpg)', {
        coverUrl: 'https://example.test/cover.jpg',
      }),
      post('![另一篇](/posts/shared.jpg)', { id: 8, slug: 'second', title: '另一篇文章' }),
    ];
    const before = structuredClone(posts);
    const sources = collectArticleImageSources(posts, parseHtml);
    expect(sources).toEqual([
      {
        url: 'https://example.test/cover.jpg',
        alt: '说明',
        postId: 7,
        postSlug: 'travel',
        postTitle: '旅行',
        publishedAt: '2026-10-04T00:00:00Z',
      },
      {
        url: '/posts/shared.jpg',
        alt: '正文',
        postId: 7,
        postSlug: 'travel',
        postTitle: '旅行',
        publishedAt: '2026-10-04T00:00:00Z',
      },
      {
        url: '/posts/shared.jpg',
        alt: '另一篇',
        postId: 8,
        postSlug: 'second',
        postTitle: '另一篇文章',
        publishedAt: '2026-10-04T00:00:00Z',
      },
    ]);
    expect(sources.every((source) => !('id' in source))).toBe(true);
    expect(posts).toEqual(before);
  });

  it('保留引用、GFM、高亮和颜色语法，排除metadata、代码、公式与未使用引用', () => {
    const source = [
      '<metadata>\ncover: /metadata-cover.png\nsummary: "![private](/metadata.png)"\n</metadata>',
      '==![==说明==](/highlight.png)==',
      '<color=red>![颜色][PHOTO]</color>',
      '| 图片 |\n| --- |\n| ![表格](table.png) |',
      '[photo]: /reference.png',
      '[unused]: /unused.png',
      '`![inline](/inline.png)`',
      '```mermaid\n![code](/code.png)\n```',
      '$![math](/math.png)$',
      '$$\n![display](/display.png)\n$$',
    ].join('\n\n');
    const parser = vi.fn(parseHtml);
    expect(collectArticleImageSources([post(source)], parser).map(({ url, alt }) => [url, alt])).toEqual([
      ['/highlight.png', '说明'],
      ['/reference.png', '颜色'],
      ['/posts/travel/table.png', '表格'],
    ]);
    expect(parser).toHaveBeenCalledOnce();
    expect(parser.mock.calls[0][0]).not.toContain('metadata-cover');
    expect(parser.mock.calls[0][0]).not.toContain('metadata.png');
  });

  it('HTML用inert template解析，不执行脚本、不挂入文档，过滤非正文图片容器', () => {
    const source = [
      '<script>globalThis.articleGalleryExecuted = true</script>',
      '<base href="https://wrong.example/">',
      '<img src="safe.png?x=1&amp;y=2" alt="A &amp; B" onerror="globalThis.articleGalleryExecuted = true">',
      '<pre><img src="/pre.png"></pre>',
      '<code><img src="/code.png"></code>',
      '<svg><foreignObject><img src="/svg.png"></foreignObject></svg>',
      '<template><img src="/template.png"></template>',
      '<noscript><img src="/noscript.png"></noscript>',
      '<textarea><img src="/textarea.png"></textarea>',
    ].join('\n\n');
    expect(collectArticleImageSources([post(source)], parseHtml).map(({ url, alt }) => [url, alt])).toEqual([
      ['/posts/travel/safe.png?x=1&y=2', 'A & B'],
    ]);
    expect('articleGalleryExecuted' in globalThis).toBe(false);
    expect(document.querySelectorAll('img, script, base, template')).toHaveLength(0);
  });

  it.each([
    'javascript:alert(1)',
    'data:image/png;base64,abc',
    '//example.test/a.png',
    'https://user:secret@example.test/a.png',
    '/a%5Cb.png',
    '/a%00b.png',
    '/a%ZZ.png',
    '#image',
  ])('正文与封面拒绝不安全URL：%s', (url) => {
    expect(collectArticleImageSources([post(`<img src="${url}">`, { coverUrl: url })], parseHtml)).toEqual([]);
  });

  it('无效元信息在解析HTML前失败，不泄露元信息中的图片', () => {
    const parser = vi.fn(parseHtml);
    expect(() =>
      collectArticleImageSources([post('<metadata>\ntitle: a\ntitle: b\n</metadata>\n![body](/body.png)')], parser),
    ).toThrow('YAML');
    expect(parser).not.toHaveBeenCalled();
  });
});
