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
    expect(() => parseContent(JSON.stringify({ version: 1, posts: [] }))).toThrow(/unsupported content.json version/);
  });
  it('缺 site 对象时报错', () => {
    const bad = JSON.parse(v2);
    delete bad.site;
    expect(() => parseContent(JSON.stringify(bad))).toThrow(/site/);
  });
  it('非法根对象、分页和路径在写文件前失败', () => {
    expect(() => parseContent('null')).toThrow(/root/);
    for (const postsPerPage of [0, -1, 0.5, '10']) {
      const bad = JSON.parse(v2);
      bad.site.postsPerPage = postsPerPage;
      expect(() => parseContent(JSON.stringify(bad))).toThrow(/postsPerPage/);
    }
    const bad = JSON.parse(v2);
    bad.posts[0].slug = '../../escape';
    expect(() => parseContent(JSON.stringify(bad))).toThrow(/posts\[0\].slug/);
  });
  it('重复输出路径和嵌套必需字段校验', () => {
    const bad = JSON.parse(v2);
    bad.posts.push({ ...bad.posts[0], id: 2 });
    expect(() => parseContent(JSON.stringify(bad))).toThrow(/duplicate/);
    bad.posts.pop();
    bad.albums[0].photos[0].url = null;
    expect(() => parseContent(JSON.stringify(bad))).toThrow(/photos\[0\].url/);
  });
  it('文章封面为可选新增字段，兼容旧快照并拒绝无效类型', () => {
    const input = JSON.parse(v2);
    expect(parseContent(JSON.stringify(input)).posts[0].coverUrl).toBeUndefined();
    input.posts[0].coverUrl = '/uploads/media/cover.png';
    expect(parseContent(JSON.stringify(input)).posts[0].coverUrl).toBe('/uploads/media/cover.png');
    input.posts[0].coverUrl = null;
    expect(parseContent(JSON.stringify(input)).posts[0].coverUrl).toBeNull();
    input.posts[0].coverUrl = 42;
    expect(() => parseContent(JSON.stringify(input))).toThrow(/posts\[0\].coverUrl/);
  });

  it('文章相册开关为可选布尔字段，兼容旧快照默认隐藏', () => {
    const input = JSON.parse(v2);
    expect(parseContent(JSON.stringify(input)).site.articleGalleryEnabled).toBeUndefined();
    for (const enabled of [true, false]) {
      input.site.articleGalleryEnabled = enabled;
      expect(parseContent(JSON.stringify(input)).site.articleGalleryEnabled).toBe(enabled);
    }
  });

  it.each([null, 0, 1, 'false', 'true', {}, []])('拒绝非布尔的文章相册开关：%j', (value) => {
    const input = JSON.parse(v2);
    input.site.articleGalleryEnabled = value;
    expect(() => parseContent(JSON.stringify(input))).toThrow(/site.articleGalleryEnabled/);
  });

  it('相册元信息兼容旧快照，可保存自定义名称和空说明', () => {
    const input = JSON.parse(v2);
    const legacy = parseContent(JSON.stringify(input));
    expect(legacy.site.articleGalleryName).toBeUndefined();
    expect(legacy.site.articleGalleryDescription).toBeUndefined();
    input.site.articleGalleryName = '旅行影像';
    input.site.articleGalleryDescription = '';
    expect(parseContent(JSON.stringify(input)).site).toEqual(
      expect.objectContaining({
        articleGalleryName: '旅行影像',
        articleGalleryDescription: '',
      }),
    );
  });

  it('旧照片快照兼容，新增视频和实况字段保留独立播放源与原件', () => {
    const input = JSON.parse(v2);
    expect(parseContent(v2).albums[0].photos[0].mediaType).toBeUndefined();
    for (const mediaType of ['image', 'video', 'live_photo']) {
      Object.assign(input.albums[0].photos[0], {
        mediaType,
        originalUrl: '/uploads/original.heic',
        videoUrl: 'https://cdn.example.com/motion.mp4',
        motionOriginalUrl: '/uploads/original.mov',
        durationMs: 3200,
      });
      expect(parseContent(JSON.stringify(input)).albums[0].photos[0]).toEqual(
        expect.objectContaining({
          mediaType,
          originalUrl: '/uploads/original.heic',
          durationMs: 3200,
        }),
      );
    }
    Object.assign(input.albums[0].photos[0], {
      mediaType: 'image',
      originalUrl: '',
      videoUrl: '',
      motionOriginalUrl: '',
      durationMs: null,
    });
    expect(() => parseContent(JSON.stringify(input))).not.toThrow();
  });

  it.each([null, 'gif', 'LIVE', 42, {}, []])('拒绝非法相册媒体类型：%j', (mediaType) => {
    const input = JSON.parse(v2);
    input.albums[0].photos[0].mediaType = mediaType;
    expect(() => parseContent(JSON.stringify(input))).toThrow('photos[0].mediaType');
  });

  it.each(['originalUrl', 'videoUrl', 'motionOriginalUrl'])('相册媒体地址拒绝不安全来源：%s', (key) => {
    for (const value of [
      null,
      42,
      'javascript:alert(1)',
      'data:video/mp4;base64,a',
      'blob:https://example.com/id',
      '//evil.example/file',
      '/%2Fevil.example/file',
      '/uploads\\file',
      '/uploads/%5Cfile',
      '/uploads/%0afile',
      'https://user:password@example.com/file',
      ' /uploads/file',
    ]) {
      const input = JSON.parse(v2);
      input.albums[0].photos[0][key] = value;
      expect(() => parseContent(JSON.stringify(input))).toThrow(`photos[0].${key}`);
    }
  });

  it('动态媒体必须有播放源，时长为非负整数或null', () => {
    const input = JSON.parse(v2);
    const photo = input.albums[0].photos[0];
    for (const mediaType of ['video', 'live_photo']) {
      Object.assign(photo, { mediaType, videoUrl: '' });
      expect(() => parseContent(JSON.stringify(input))).toThrow('photos[0].videoUrl');
    }
    Object.assign(photo, { mediaType: 'video', videoUrl: '/uploads/play.mp4' });
    for (const durationMs of [-1, 1.5, '1000', Number.MAX_SAFE_INTEGER + 1]) {
      photo.durationMs = durationMs;
      expect(() => parseContent(JSON.stringify(input))).toThrow('photos[0].durationMs');
    }
    for (const durationMs of [null, 0, 125000]) {
      photo.durationMs = durationMs;
      expect(() => parseContent(JSON.stringify(input))).not.toThrow();
    }
  });

  it.each(['articleGalleryName', 'articleGalleryDescription'])('相册元信息必须为字符串：%s', (key) => {
    for (const value of [null, 42, false, {}, []]) {
      const input = JSON.parse(v2);
      input.site[key] = value;
      expect(() => parseContent(JSON.stringify(input))).toThrow(`site.${key}`);
    }
  });
});
