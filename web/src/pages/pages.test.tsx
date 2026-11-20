import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { ContentAlbum, ContentPage, ContentPost, SiteInfo } from '../lib/content';
import type { RenderedMarkdown } from '../lib/markdown';
import { AlbumIndexPage, AlbumPage, PhotoPage } from './AlbumPages';
import { ArchivePage } from './ArchivePage';
import { CategoryIndexPage, CategoryPage } from './CategoryPages';
import { HomePage } from './HomePage';
import { PostPage } from './PostPage';
import { TagIndexPage, TagPage } from './TagPages';
import { CustomPage } from './CustomPage';

const site: SiteInfo = {
  title: '测试博客',
  subtitle: '副标题',
  cdnUrl: '',
  postsPerPage: 10,
  commentsDefault: false,
};

const navPages: ContentPage[] = [
  {
    id: 1,
    slug: 'about',
    title: '关于',
    summary: '',
    contentMd: '',
    navOrder: 2,
    updatedAt: '2026-10-01T00:00:00Z',
  },
  {
    id: 2,
    slug: 'links',
    title: '友链',
    summary: '',
    contentMd: '',
    navOrder: 1,
    updatedAt: '2026-10-01T00:00:00Z',
  },
];

const post: ContentPost = {
  id: 1,
  slug: 'hello',
  title: 'Hello',
  summary: '摘要',
  contentMd: '',
  category: { id: 1, name: '技术', slug: 'tech', description: '' },
  tags: [{ id: 1, name: 'rust', slug: 'rust' }],
  publishedAt: '2026-10-01T00:00:00Z',
  updatedAt: '2026-10-02T00:00:00Z',
  commentsEnabled: true,
};

const rendered: RenderedMarkdown = {
  html: '<h1 id="a">A</h1>',
  toc: [{ level: 1, id: 'a', text: 'A' }],
  hasMath: false,
  hasTable: true,
  hasCode: false,
  hasMermaid: false,
  mermaidFailed: false,
  warnings: [],
};

describe('Layout（导航与站点信息）', () => {
  it('标题/副标题/导航：首页 归档 相册 + 自定义页按 navOrder + RSS', () => {
    const html = renderToStaticMarkup(<HomePage site={site} navPages={navPages} posts={[]} page={1} totalPages={1} />);
    expect(html).toContain('测试博客');
    expect(html).toContain('副标题');
    expect(html).toContain('href="/archive/"');
    expect(html).toContain('href="/albums/"');
    expect(html).toContain('href="/pages/about/"');
    expect(html).toContain('href="/feed.xml"');
    // navOrder: 友链(1) 在 关于(2) 之前
    expect(html.indexOf('友链')).toBeLessThan(html.indexOf('关于'));
  });
});

describe('HomePage', () => {
  it('slug 在链接中作为一个 URL 路径段编码', () => {
    const slug = '中文?草稿#1';
    const html = renderToStaticMarkup(
      <HomePage
        site={site}
        navPages={[{ ...navPages[0], slug }]}
        posts={[{ ...post, slug }]}
        page={1}
        totalPages={1}
      />,
    );
    expect(html).toContain(`href="/posts/${encodeURIComponent(slug)}/"`);
    expect(html).toContain(`href="/pages/${encodeURIComponent(slug)}/"`);
  });
  it('文章列表与分页', () => {
    const html = renderToStaticMarkup(<HomePage site={site} navPages={[]} posts={[post]} page={2} totalPages={3} />);
    expect(html).toContain('href="/posts/hello/"');
    expect(html).toContain('Hello');
    expect(html).toContain('2 / 3');
    expect(html).toContain('href="/"'); // 上一页回到首页
    expect(html).toContain('href="/page/3/"');
  });
  it('空列表提示', () => {
    const html = renderToStaticMarkup(<HomePage site={site} navPages={[]} posts={[]} page={1} totalPages={1} />);
    expect(html).toContain('还没有发布文章');
  });
});

describe('PostPage', () => {
  it('目录、分类/标签链接、评论区挂载点', () => {
    const html = renderToStaticMarkup(
      <PostPage site={site} navPages={[]} post={post} rendered={rendered} apiBase="/api" />,
    );
    expect(html).toContain('class="toc mt-6"');
    expect(html).toContain('href="#a"');
    expect(html).toContain('href="/categories/tech/"');
    expect(html).toContain('href="/tags/rust/"');
    expect(html).toContain('data-comments');
    expect(html).toContain('data-slug="hello"');
    expect(html).toContain('data-api-base="/api"');
  });
  it('commentsEnabled=false 时无评论区', () => {
    const html = renderToStaticMarkup(
      <PostPage
        site={site}
        navPages={[]}
        post={{ ...post, commentsEnabled: false }}
        rendered={{ ...rendered, toc: [] }}
        apiBase=""
      />,
    );
    expect(html).not.toContain('data-comments');
    expect(html).not.toContain('toc-title');
  });
});

describe('ArchivePage', () => {
  it('按年/月分组', () => {
    const html = renderToStaticMarkup(
      <ArchivePage
        site={site}
        navPages={[]}
        posts={[post, { ...post, id: 2, slug: 'old', title: '旧文', publishedAt: '2025-12-01T00:00:00Z' }]}
      />,
    );
    expect(html).toContain('>2026<');
    expect(html).toContain('>2025<');
    expect(html).toContain('10 月');
    expect(html).toContain('旧文');
  });
});

describe('TagPages / CategoryPages', () => {
  it('分类和标签详情保留相同的日期、编码链接和文章顺序', () => {
    const posts = [
      { ...post, slug: '中文?标题#1' },
      { ...post, id: 2, title: '第二篇', publishedAt: null },
    ];
    const pages = [
      <TagPage site={site} navPages={[]} tag={post.tags[0]} posts={posts} />,
      <CategoryPage site={site} navPages={[]} category={post.category!} posts={posts} />,
    ];
    for (const page of pages) {
      const html = renderToStaticMarkup(page);
      expect(html).toContain(`href="/posts/${encodeURIComponent(posts[0].slug)}/"`);
      expect(html).toContain(
        '<time dateTime="2026-10-01T00:00:00Z" class="shrink-0 text-sm text-neutral-500">2026-10-01</time>',
      );
      expect(html).toContain('<time dateTime="" class="shrink-0 text-sm text-neutral-500"></time>');
      expect(html.indexOf('Hello')).toBeLessThan(html.indexOf('第二篇'));
    }
  });
  it('标签索引带计数，详情列文章', () => {
    const index = renderToStaticMarkup(
      <TagIndexPage
        site={site}
        navPages={[]}
        tags={[{ id: 1, name: 'rust', slug: 'rust' }]}
        counts={new Map([['rust', 2]])}
      />,
    );
    expect(index).toContain('href="/tags/rust/"');
    expect(index).toContain('×2');
    const detail = renderToStaticMarkup(
      <TagPage site={site} navPages={[]} tag={{ id: 1, name: 'rust', slug: 'rust' }} posts={[post]} />,
    );
    expect(detail).toContain('href="/tags/"');
    expect(detail).toContain('Hello');
  });
  it('分类索引与详情', () => {
    const index = renderToStaticMarkup(
      <CategoryIndexPage
        site={site}
        navPages={[]}
        categories={[{ id: 1, name: '技术', slug: 'tech', description: '技术文章' }]}
        counts={new Map([['tech', 1]])}
      />,
    );
    expect(index).toContain('技术文章');
    const detail = renderToStaticMarkup(
      <CategoryPage
        site={site}
        navPages={[]}
        category={{ id: 1, name: '技术', slug: 'tech', description: '' }}
        posts={[post]}
      />,
    );
    expect(detail).toContain('Hello');
  });
});

describe('文章与导航页目录', () => {
  it('保留各页可访问名称、标题层级、中文锚点编码和空目录行为', () => {
    const toc = [{ level: 2, id: '中文 标题#1', text: '章节' }];
    const pages = [
      {
        label: '文章目录',
        page: <PostPage site={site} navPages={[]} post={post} rendered={{ ...rendered, toc }} apiBase="" />,
      },
      {
        label: '页面目录',
        page: <CustomPage site={site} navPages={[]} page={navPages[0]} rendered={{ ...rendered, toc }} />,
      },
    ];
    for (const { label, page } of pages) {
      const html = renderToStaticMarkup(page);
      expect(html).toContain(`aria-label="${label}"`);
      expect(html).toContain('class="toc-level-2"');
      expect(html).toContain(`href="#${encodeURIComponent(toc[0].id)}"`);
      expect(html).toContain('章节');
    }
    const empty = renderToStaticMarkup(
      <CustomPage site={site} navPages={[]} page={navPages[0]} rendered={{ ...rendered, toc: [] }} />,
    );
    expect(empty).not.toContain('toc-title');
    expect(empty).toContain('<h1 id="a">A</h1>');
  });
});

const album: ContentAlbum = {
  id: 1,
  slug: 'trip',
  name: '旅行',
  description: '出去玩',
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
};

describe('AlbumPages', () => {
  it('相册索引：封面+册名+张数', () => {
    const html = renderToStaticMarkup(<AlbumIndexPage site={site} navPages={[]} albums={[album]} />);
    expect(html).toContain('href="/albums/trip/"');
    expect(html).toContain('旅行');
    expect(html).toContain('2 张');
    expect(html).toContain('src="https://cdn/11t.jpg"'); // 无 coverUrl 时用首张缩略图
  });
  it('相册网格：照片链接到单张页', () => {
    const html = renderToStaticMarkup(<AlbumPage site={site} navPages={[]} album={album} />);
    expect(html).toContain('href="/albums/trip/11/"');
    expect(html).toContain('href="/albums/trip/12/"');
  });
  it('单张大图：说明/时间/上下张导航', () => {
    const [first, second] = album.photos;
    const htmlFirst = renderToStaticMarkup(
      <PhotoPage site={site} navPages={[]} album={album} photo={first} prev={null} next={second} />,
    );
    expect(htmlFirst).toContain('src="https://cdn/11.jpg"');
    expect(htmlFirst).toContain('第一张');
    expect(htmlFirst).toContain('2026-09-01');
    expect(htmlFirst).toContain('href="/albums/trip/12/"'); // 下一张
    expect(htmlFirst).not.toContain('上一张');
    const htmlLast = renderToStaticMarkup(
      <PhotoPage site={site} navPages={[]} album={album} photo={second} prev={first} next={null} />,
    );
    expect(htmlLast).toContain('上一张');
    expect(htmlLast).not.toContain('下一张');
  });
});
