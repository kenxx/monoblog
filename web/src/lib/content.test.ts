import { describe, expect, it } from 'vitest';
import { CONTENT_VERSION, parseContent } from './content';

const v2 = JSON.stringify({
  version: 2,
  generatedAt: '2026-10-04T00:00:00Z',
  site: {
    title: '测试博客',
    subtitle: '副标题',
    cdnUrl: 'https://cdn.example.com',
    postsPerPage: 10,
    commentsDefault: false,
  },
  posts: [
    {
      id: 1,
      slug: 'hello',
      title: 'Hello',
      summary: '',
      contentMd: 'hi',
      category: null,
      tags: [],
      publishedAt: null,
      updatedAt: '2026-10-04T00:00:00Z',
      commentsEnabled: true,
    },
  ],
  pages: [
    {
      id: 1,
      slug: 'about',
      title: '关于',
      summary: '',
      contentMd: 'about',
      navOrder: 1,
      updatedAt: '2026-10-04T00:00:00Z',
    },
  ],
  categories: [],
  tags: [],
  albums: [
    {
      id: 1,
      slug: 'trip',
      name: '旅行',
      description: '',
      coverUrl: null,
      photoCount: 1,
      photos: [
        {
          id: 11,
          url: 'https://cdn.example.com/11.jpg',
          thumbUrl: 'https://cdn.example.com/11t.jpg',
          caption: '第一张',
          takenAt: null,
          sortOrder: 1,
        },
      ],
    },
  ],
});

describe('parseContent (v2)', () => {
  it('CONTENT_VERSION 为 2', () => {
    expect(CONTENT_VERSION).toBe(2);
  });
  it('解析 v2 文档的 site / pages / albums / commentsEnabled', () => {
    const c = parseContent(v2);
    expect(c.site.title).toBe('测试博客');
    expect(c.site.postsPerPage).toBe(10);
    expect(c.posts[0].commentsEnabled).toBe(true);
    expect(c.pages[0].slug).toBe('about');
    expect(c.albums[0].photos[0].thumbUrl).toContain('11t.jpg');
  });
  it('拒绝旧版本', () => {
    expect(() => parseContent(JSON.stringify({ version: 1, posts: [] }))).toThrow(
      /unsupported content.json version/,
    );
  });
  it('缺 site 对象时报错', () => {
    const bad = JSON.parse(v2);
    delete bad.site;
    expect(() => parseContent(JSON.stringify(bad))).toThrow(/site/);
  });
});
