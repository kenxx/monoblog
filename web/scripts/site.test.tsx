import { describe, expect, it, vi } from 'vitest';
import type { SiteContent } from '../src/lib/content.js';
import type { RenderedMarkdown } from '../src/lib/markdown.js';
import { buildSite, planSite } from './site.js';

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

const opts = {
  baseUrl: 'https://blog.example.com',
  apiBase: '/api',
  assets: {
    styles: ['/assets/styles-fixed.css'],
    mathStyle: '/assets/katex.css',
    galleryStyle: '/assets/gallery.css',
    tableSort: '/assets/table-sort-fixed.js',
    codeTools: '/assets/code-tools-fixed.js',
    galleryViewer: '/assets/gallery.js',
    comments: '/assets/comments-fixed.js',
  },
};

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
    expect(hello).toContain('src="/assets/table-sort-fixed.js"');
    expect(hello).toContain('src="/assets/code-tools-fixed.js"');
    expect(hello).toContain('src="/assets/comments-fixed.js"');
    expect(hello).toContain('href="/assets/styles-fixed.css"');
    expect(hello).not.toContain('/src/');
    expect(hello).toContain('data-comments');
    expect(hello).toContain('data-api-base="/api"');
    // 构建期 mermaid 已转 SVG：无需前端 mermaid 脚本
    expect(hello).toContain('<svg');
    const plain = byPath.get('posts/plain/index.html')!;
    expect(plain).not.toContain('/assets/comments-fixed.js');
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
  it('基地址规范化，拒绝无法用于公开 URL 的协议与查询参数', async () => {
    const simple: SiteContent = { ...fixture, posts: [], pages: [], albums: [] };
    const { pages } = await buildSite(simple, { ...opts, baseUrl: 'https://blog.example.com///' });
    const sitemap = pages.find((p) => p.relPath === 'sitemap.xml')!.html;
    expect(sitemap).toContain('<loc>https://blog.example.com/tags/</loc>');
    for (const baseUrl of ['javascript:alert(1)', 'https://blog.example.com/?q=1', 'https://blog.example.com/blog']) {
      await expect(buildSite(simple, { ...opts, baseUrl })).rejects.toThrow(/BUILD_SITE_URL/);
    }
  });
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

describe('planSite 页面依赖', () => {
  const changed = (before: SiteContent, after: SiteContent): string[] => {
    const inputs = new Map(planSite(before, opts).map((p) => [p.relPath, JSON.stringify(p.input)]));
    return planSite(after, opts)
      .filter((p) => inputs.get(p.relPath) !== JSON.stringify(p.input))
      .map((p) => p.relPath)
      .sort();
  };
  const withUnrelatedTaxonomies = (): SiteContent => {
    const content = structuredClone(fixture);
    content.tags.push({ id: 2, slug: 'other', name: '其他' });
    content.categories.push({ id: 2, slug: 'other', name: '其他', description: '' });
    return content;
  };

  it('计划和无正文页面保持懒渲染，警告在实际页面渲染时附路径', async () => {
    const rendered: RenderedMarkdown = {
      html: '<p>cached</p>',
      toc: [],
      hasMath: false,
      hasTable: false,
      hasCode: false,
      hasMermaid: false,
      mermaidFailed: false,
      warnings: ['warning'],
    };
    const markdown = vi.fn(async () => rendered);
    const plans = planSite(fixture, opts, markdown);
    expect(markdown).not.toHaveBeenCalled();
    await plans.find((p) => p.relPath === 'index.html')!.render();
    expect(markdown).not.toHaveBeenCalled();
    const article = await plans.find((p) => p.relPath === 'posts/hello/index.html')!.render();
    expect(markdown).toHaveBeenCalledExactlyOnceWith(fixture.posts[0].contentMd);
    expect(article.warnings).toEqual(['[posts/hello] warning']);
    const custom = await plans.find((p) => p.relPath === 'pages/about/index.html')!.render();
    expect(markdown).toHaveBeenCalledTimes(2);
    expect(custom.warnings).toEqual(['[pages/about] warning']);
  });

  it('正文只影响文章；sitemap只依赖更新日期', () => {
    const before = withUnrelatedTaxonomies();
    const after = structuredClone(before);
    after.posts[0].contentMd = '# Changed body';
    after.posts[0].updatedAt = '2026-10-02T23:00:00Z';
    expect(changed(before, after)).toEqual(['posts/hello/index.html']);
    after.posts[0].updatedAt = '2026-10-03T00:00:00Z';
    expect(changed(before, after)).toEqual(['posts/hello/index.html', 'sitemap.xml']);
  });

  it('标题影响对应列表，摘要不影响分类、标签详情或归档', () => {
    const before = withUnrelatedTaxonomies();
    const title = structuredClone(before);
    title.posts[0].title = 'Changed title';
    expect(changed(before, title)).toEqual([
      'archive/index.html',
      'categories/tech/index.html',
      'feed.xml',
      'index.html',
      'posts/hello/index.html',
      'tags/rust/index.html',
    ]);
    const summary = structuredClone(before);
    summary.posts[0].summary = 'Changed summary';
    expect(changed(before, summary)).toEqual(['feed.xml', 'index.html', 'posts/hello/index.html']);
  });

  it('首页分页只依赖本页摘要，RSS只依赖前20篇', () => {
    const before = structuredClone(fixture);
    before.site.postsPerPage = 1;
    const after = structuredClone(before);
    after.posts[0].summary = 'Changed summary';
    expect(changed(before, after)).toEqual(['feed.xml', 'index.html', 'posts/hello/index.html']);
    const many = structuredClone(fixture);
    many.posts = Array.from({ length: 21 }, (_, i) => ({
      ...structuredClone(fixture.posts[0]),
      id: i + 1,
      slug: `post-${i + 1}`,
      publishedAt: new Date(Date.UTC(2026, 9, 31 - i)).toISOString(),
    }));
    const oldest = structuredClone(many);
    oldest.posts[20].title = 'Changed outside feed';
    const paths = changed(many, oldest);
    expect(paths).not.toContain('feed.xml');
    expect(paths).not.toContain('index.html');
    expect(paths).not.toContain('page/2/index.html');
    expect(paths).toContain('page/3/index.html');
  });

  it('分类和标签成员变化仅影响实际成员、计数及文章展示', () => {
    const before = withUnrelatedTaxonomies();
    const category = structuredClone(before);
    category.posts[0].category = category.categories[1];
    expect(changed(before, category)).toEqual([
      'categories/index.html',
      'categories/other/index.html',
      'categories/tech/index.html',
      'index.html',
      'posts/hello/index.html',
    ]);
    const tag = structuredClone(before);
    tag.posts[0].tags = [tag.tags[1]];
    expect(changed(before, tag)).toEqual([
      'posts/hello/index.html',
      'tags/index.html',
      'tags/other/index.html',
      'tags/rust/index.html',
    ]);
    const description = structuredClone(before);
    description.categories[0].description = 'Changed description';
    description.posts[0].category!.description = 'Changed description';
    expect(changed(before, description)).toEqual(['categories/index.html', 'categories/tech/index.html']);
  });

  it('照片说明、日期与缩略图分别依赖网格、大图和有效封面', () => {
    const caption = structuredClone(fixture);
    caption.albums[0].photos[0].caption = 'Changed caption';
    expect(changed(fixture, caption)).toEqual([
      'albums/index.html',
      'albums/trip/11/index.html',
      'albums/trip/index.html',
    ]);
    const date = structuredClone(fixture);
    date.albums[0].photos[0].takenAt = '2026-10-01T00:00:00Z';
    expect(changed(fixture, date)).toEqual([
      'albums/index.html',
      'albums/trip/11/index.html',
      'albums/trip/index.html',
    ]);
    const thumbnail = structuredClone(fixture);
    thumbnail.albums[0].photos[0].thumbUrl = 'https://cdn/new-thumb.jpg';
    expect(changed(fixture, thumbnail)).toEqual(['albums/index.html', 'albums/trip/index.html']);
    const order = structuredClone(fixture);
    order.albums[0].photos[1].sortOrder = 20; // 顺序未变，不应仅因原始 sortOrder 变化重新渲染。
    expect(changed(fixture, order)).toEqual([]);
  });

  it('照片重新排序只影响网格及邻接 ID 已改变的照片页', () => {
    const after = structuredClone(fixture);
    after.albums[0].photos[0].sortOrder = 3;
    expect(changed(fixture, after)).toEqual([
      'albums/trip/11/index.html',
      'albums/trip/12/index.html',
      'albums/trip/index.html',
    ]);
  });

  it('忽略快照时间和未展示的站点设置；RSS no-op 不改变键', async () => {
    const after = structuredClone(fixture);
    after.generatedAt = '2026-10-05T00:00:00Z';
    after.site.cdnUrl = 'https://cdn.example.com';
    after.site.commentsDefault = true;
    expect(changed(fixture, after)).toEqual([]);
    const oldFeed = planSite(fixture, opts).find((p) => p.relPath === 'feed.xml')!;
    const newFeed = planSite(after, opts).find((p) => p.relPath === 'feed.xml')!;
    expect(oldFeed.input).toEqual(newFeed.input);
    expect((await newFeed.render()).html).toContain(new Date(after.generatedAt).toUTCString());
  });

  it('导航正文只影响自身，导航标题影响所有 HTML，基地址变化同步更新 HTML 和 XML', () => {
    const body = structuredClone(fixture);
    body.pages[0].contentMd = 'Changed body';
    expect(changed(fixture, body)).toEqual(['pages/about/index.html']);
    const title = structuredClone(fixture);
    title.pages[0].title = 'Changed navigation';
    expect(changed(fixture, title)).toEqual(
      planSite(fixture, opts)
        .filter((p) => p.relPath.endsWith('.html'))
        .map((p) => p.relPath)
        .sort(),
    );
    const oldPlans = new Map(planSite(fixture, opts).map((p) => [p.relPath, JSON.stringify(p.input)]));
    expect(
      planSite(fixture, { ...opts, baseUrl: 'https://new.example.com' })
        .filter((p) => oldPlans.get(p.relPath) !== JSON.stringify(p.input))
        .map((p) => p.relPath)
        .sort(),
    ).toEqual([...oldPlans.keys()].sort());
  });

  it('文章分享包含更新时间；归档只在无发布时间时依赖更新年月', () => {
    const before = structuredClone(fixture);
    before.posts[0].publishedAt = null;
    const after = structuredClone(before);
    after.posts[0].updatedAt = '2026-11-02T00:00:00Z';
    expect(changed(before, after)).toEqual(['archive/index.html', 'posts/hello/index.html', 'sitemap.xml']);
    after.posts[0].updatedAt = '2026-10-03T00:00:00Z';
    expect(changed(before, after)).toEqual(['posts/hello/index.html', 'sitemap.xml']);
  });

  it('撤回文章和分页收缩不会留下已删除的页面计划', () => {
    const before = structuredClone(fixture);
    before.site.postsPerPage = 1;
    expect(planSite(before, opts).map((p) => p.relPath)).toContain('page/2/index.html');
    const after = structuredClone(before);
    after.posts.pop();
    const paths = planSite(after, opts).map((p) => p.relPath);
    expect(paths).not.toContain('page/2/index.html');
    expect(paths).not.toContain('posts/plain/index.html');
    expect(changed(before, after)).toEqual(['archive/index.html', 'feed.xml', 'index.html', 'sitemap.xml']);
  });
});

describe('读者导航与分享', () => {
  it('首页只展示一次推荐文章，并生成文章的分享和相关阅读', async () => {
    const content = structuredClone(fixture);
    content.posts[0].coverUrl = '/uploads/cover.jpg';
    content.posts[1].category = content.posts[0].category;
    const plans = planSite(content, opts, async () => ({
      html: '<p>正文</p>',
      toc: [],
      hasMath: false,
      hasTable: false,
      hasCode: false,
      hasMermaid: false,
      mermaidFailed: false,
      warnings: [],
    }));
    const home = (await plans.find((p) => p.relPath === 'index.html')!.render()).html;
    expect(home).toContain('近期推荐');
    expect(home.match(/href="\/posts\/hello\/"/g)).toHaveLength(1);
    expect(home).toContain('href="/categories/"');
    expect(home).toContain('href="/tags/"');
    expect(home).toContain('href="#main-content"');
    expect(home).toContain('href="/" aria-current="page"');
    const article = (await plans.find((p) => p.relPath === 'posts/hello/index.html')!.render()).html;
    expect(article).toContain('rel="canonical" href="https://blog.example.com/posts/hello/"');
    expect(article).toContain('property="og:image" content="https://blog.example.com/uploads/cover.jpg"');
    expect(article).toContain('"@type":"BlogPosting"');
    expect(article).toContain('相关阅读');
    expect(article).toContain('href="/posts/plain/"');
    const after = structuredClone(content);
    after.posts[1].title = 'Updated related title';
    const oldInput = plans.find((p) => p.relPath === 'posts/hello/index.html')!.input;
    const newInput = planSite(after, opts).find((p) => p.relPath === 'posts/hello/index.html')!.input;
    expect(newInput).not.toEqual(oldInput);
    after.posts[0].coverUrl = '/uploads/new-cover.jpg';
    const oldHome = plans.find((p) => p.relPath === 'index.html')!.input;
    const newHome = planSite(after, opts).find((p) => p.relPath === 'index.html')!.input;
    expect(newHome).not.toEqual(oldHome);
  });
});

it('只向实际含公式的内容页和相册页注入专属样式', async () => {
  const content = {
    ...fixture,
    posts: fixture.posts.map((post, index) => ({
      ...post,
      contentMd: index === 0 ? '欧拉公式 $e^{iπ}+1=0$' : '金额：\\$100，或 `$f(x)$`',
    })),
  };
  const { pages } = await buildSite(content, opts);
  const html = (path: string) => pages.find((item) => item.relPath === path)?.html;
  expect(html('posts/hello/index.html')).toContain('/assets/katex.css');
  expect(html('posts/plain/index.html')).not.toContain('/assets/katex.css');
  expect(html('pages/about/index.html')).not.toContain('/assets/katex.css');
  expect(html('index.html')).not.toMatch(/assets\/(gallery|katex)\.css/);
  expect(html('albums/index.html')).toContain('/assets/gallery.css');
  expect(html('albums/trip/11/index.html')).toContain('/assets/gallery.css');
  expect(html('albums/trip/11/index.html')).not.toContain('/assets/katex.css');
});

it('样式变更只让相关缓存页面失效', () => {
  const content = {
    ...fixture,
    posts: fixture.posts.map((post, index) => (index === 0 ? { ...post, contentMd: '$x$' } : post)),
  };
  const index = (options: typeof opts) =>
    new Map(planSite(content, options).map((page) => [page.relPath, JSON.stringify(page.input)]));
  const before = index(opts);
  const after = index({
    ...opts,
    assets: { ...opts.assets, mathStyle: '/assets/math-new.css', galleryStyle: '/assets/gallery-new.css' },
  });
  expect(after.get('index.html')).toBe(before.get('index.html'));
  expect(after.get('posts/plain/index.html')).toBe(before.get('posts/plain/index.html'));
  expect(after.get('posts/hello/index.html')).not.toBe(before.get('posts/hello/index.html'));
  expect(after.get('albums/trip/index.html')).not.toBe(before.get('albums/trip/index.html'));
});
