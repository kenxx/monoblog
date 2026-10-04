import { describe, expect, it } from 'vitest';
import type { SiteContent } from '../src/lib/content.js';
import { buildSite } from './prerender-lib.js';

const fixture: SiteContent = {
  version: 2,
  generatedAt: '2026-10-04T00:00:00Z',
  site: {
    title: '测试博客',
    subtitle: '副标题',
    cdnUrl: '',
    postsPerPage: 10,
    commentsDefault: false,
  },
  posts: [
    {
      id: 1,
      slug: 'hello',
      title: 'Hello',
      summary: '摘要',
      contentMd: [
        '# 标题',
        '',
        '| a | b |',
        '|---|---|',
        '| 1 | 2 |',
        '',
        '```mermaid',
        'graph LR',
        '  A-->B',
        '```',
        '',
        '```js',
        'console.log(1);',
        '```',
        '',
        '[外链](https://example.com)',
        '',
      ].join('\n'),
      category: { id: 1, name: '技术', slug: 'tech', description: '技术文章' },
      tags: [{ id: 1, name: 'rust', slug: 'rust' }],
      publishedAt: '2026-10-01T00:00:00Z',
      updatedAt: '2026-10-02T00:00:00Z',
      commentsEnabled: true,
    },
    {
      id: 2,
      slug: 'plain',
      title: 'Plain',
      summary: '',
      contentMd: '```mermaid\ngraph BROKEN {{{\n```\n',
      category: null,
      tags: [],
      publishedAt: '2026-09-01T00:00:00Z',
      updatedAt: '2026-09-01T00:00:00Z',
      commentsEnabled: false,
    },
  ],
  pages: [
    {
      id: 1,
      slug: 'about',
      title: '关于',
      summary: '关于我',
      contentMd: '# 关于\n\n内容',
      navOrder: 1,
      updatedAt: '2026-10-03T00:00:00Z',
    },
  ],
  categories: [{ id: 1, name: '技术', slug: 'tech', description: '技术文章' }],
  tags: [{ id: 1, name: 'rust', slug: 'rust' }],
  albums: [
    {
      id: 1,
      slug: 'trip',
      name: '旅行',
      description: '',
      coverUrl: null,
      photoCount: 2,
      photos: [
        {
          id: 11,
          url: 'https://cdn/11.jpg',
          thumbUrl: 'https://cdn/11t.jpg',
          caption: '第一张',
          takenAt: '2026-09-01T00:00:00Z',
          sortOrder: 1,
        },
        {
          id: 12,
          url: 'https://cdn/12.jpg',
          thumbUrl: 'https://cdn/12t.jpg',
          caption: '',
          takenAt: null,
          sortOrder: 2,
        },
      ],
    },
  ],
};

const opts = { baseUrl: 'https://blog.example.com', apiBase: '/api', cssHref: '/src/main.css' };

describe('buildSite 产物清单', () => {
  it('生成全部页面与 feed / sitemap', async () => {
    const { pages } = await buildSite(fixture, opts);
    const rel = pages.map((p) => p.relPath).sort();
    for (const expected of [
      'index.html',
      'posts/hello/index.html',
      'posts/plain/index.html',
      'tags/index.html',
      'tags/rust/index.html',
      'categories/index.html',
      'categories/tech/index.html',
      'archive/index.html',
      'pages/about/index.html',
      'albums/index.html',
      'albums/trip/index.html',
      'albums/trip/11/index.html',
      'albums/trip/12/index.html',
      'feed.xml',
      'sitemap.xml',
    ]) {
      expect(rel).toContain(expected);
    }
  }, 60000);

  it('按需注入渐进增强脚本', async () => {
    const { pages } = await buildSite(fixture, opts);
    const byPath = new Map(pages.map((p) => [p.relPath, p.html]));
    const hello = byPath.get('posts/hello/index.html')!;
    expect(hello).toContain('src="/src/enhancements/table-sort.ts"');
    expect(hello).toContain('src="/src/enhancements/code-tools.ts"');
    expect(hello).toContain('src="/src/comments.ts"');
    expect(hello).toContain('data-comments');
    expect(hello).toContain('data-api-base="/api"');
    // 构建期 mermaid 已转 SVG：无需前端 mermaid 脚本
    expect(hello).toContain('<svg');
    const plain = byPath.get('posts/plain/index.html')!;
    expect(plain).not.toContain('/src/comments.ts');
    expect(plain).not.toContain('data-comments');
    const index = byPath.get('index.html')!;
    expect(index).not.toContain('table-sort');
  }, 60000);

  it('mermaid 渲染失败汇总为构建警告，不中断构建', async () => {
    const { warnings, pages } = await buildSite(fixture, opts);
    expect(warnings.some((w) => w.includes('posts/plain') && w.includes('mermaid'))).toBe(true);
    const plain = pages.find((p) => p.relPath === 'posts/plain/index.html')!;
    expect(plain.html).toContain('language-mermaid'); // 退化为原始代码块
  }, 60000);

  it('feed.xml 内容', async () => {
    const { pages } = await buildSite(fixture, opts);
    const feed = pages.find((p) => p.relPath === 'feed.xml')!.html;
    expect(feed).toContain('<rss version="2.0">');
    expect(feed).toContain('<title>测试博客</title>');
    expect(feed).toContain('https://blog.example.com/posts/hello/');
  }, 60000);
});

describe('sitemap', () => {
  it('包含全部 URL', async () => {
    const { pages } = await buildSite(fixture, opts);
    const sitemap = pages.find((p) => p.relPath === 'sitemap.xml')!.html;
    expect(sitemap).toContain('<urlset');
    for (const loc of [
      'https://blog.example.com/',
      'https://blog.example.com/posts/hello/',
      'https://blog.example.com/tags/rust/',
      'https://blog.example.com/categories/tech/',
      'https://blog.example.com/archive/',
      'https://blog.example.com/pages/about/',
      'https://blog.example.com/albums/',
      'https://blog.example.com/albums/trip/',
      'https://blog.example.com/albums/trip/11/',
    ]) {
      expect(sitemap).toContain(`<loc>${loc}</loc>`);
    }
  }, 60000);
});
