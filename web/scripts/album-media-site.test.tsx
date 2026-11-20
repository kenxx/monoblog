import { describe, expect, it } from 'vitest';
import type { ContentPhoto, SiteContent } from '../src/lib/content';
import { planSite } from './site';

const image: ContentPhoto = {
  id: 1,
  url: '/uploads/poster.webp',
  thumbUrl: '/uploads/thumb.webp',
  caption: '旅行影像',
  takenAt: null,
  sortOrder: 0,
};
const fixture = (photo: ContentPhoto = image): SiteContent => ({
  version: 2,
  generatedAt: '2026-10-04T00:00:00Z',
  site: { title: '测试', subtitle: '', cdnUrl: '', postsPerPage: 10, commentsDefault: false },
  posts: [],
  pages: [],
  categories: [],
  tags: [],
  albums: [{ id: 1, slug: 'trip', name: '旅行', description: '', coverUrl: null, photoCount: 1, photos: [photo] }],
});
const opts = {
  baseUrl: 'https://blog.example.com',
  apiBase: '',
  assets: {
    styles: ['/assets/site.css'],
    tableSort: '/assets/table.js',
    codeTools: '/assets/code.js',
    galleryViewer: '/assets/gallery.js',
    comments: '/assets/comments.js',
  },
};
const video: ContentPhoto = {
  ...image,
  mediaType: 'video',
  originalUrl: '/uploads/original.mov',
  videoUrl: '/uploads/play.mp4',
  durationMs: 125000,
};
const changed = (before: SiteContent, after: SiteContent) => {
  const old = new Map(planSite(before, opts).map((p) => [p.relPath, JSON.stringify(p.input)]));
  return planSite(after, opts)
    .filter((p) => old.get(p.relPath) !== JSON.stringify(p.input))
    .map((p) => p.relPath)
    .sort();
};
async function html(content: SiteContent, path: string) {
  return (
    await planSite(content, opts)
      .find((page) => page.relPath === path)!
      .render()
  ).html;
}

describe('公开相册媒体', () => {
  it('旧快照仍显示图片，原图下载回退到已有图片地址', async () => {
    const result = await html(fixture(), 'albums/trip/1/index.html');
    expect(result).toContain('<img src="/uploads/poster.webp"');
    expect(result).not.toContain('<video');
    expect(result).toContain('href="/uploads/poster.webp" download=""');
    const explicit = fixture({
      ...image,
      mediaType: 'image',
      originalUrl: '',
      videoUrl: '',
      motionOriginalUrl: '',
      durationMs: null,
    });
    expect(changed(fixture(), explicit)).toEqual([]);
  });

  it('视频网格与相册封面仅显示poster，详情有静止播放器及视频原件', async () => {
    const content = fixture(video);
    const grid = await html(content, 'albums/trip/index.html');
    expect(grid).toContain('src="/uploads/thumb.webp"');
    expect(grid).toContain('▶ 视频 · 2:05');
    expect(grid).not.toContain('<video');
    const index = await html(content, 'albums/index.html');
    expect(index).toContain('src="/uploads/thumb.webp"');
    expect(index).toContain('data-video="/uploads/play.mp4"');
    expect(index).not.toContain('<video');
    const detail = await html(content, 'albums/trip/1/index.html');
    expect(detail).toContain(
      '<video src="/uploads/play.mp4" poster="/uploads/poster.webp" controls="" playsInline="" preload="metadata"',
    );
    expect(detail).not.toContain('autoPlay');
    expect(detail).not.toContain('muted=""');
    expect(detail).toContain('href="/uploads/original.mov" download=""');
    expect(detail).toContain('下载视频原件');
  });

  it('实况照片使用手动播放的静音循环播放器，保留两份原件', async () => {
    const content = fixture({
      ...video,
      mediaType: 'live_photo',
      originalUrl: '/uploads/original.heic',
      motionOriginalUrl: '/uploads/motion.mov',
    });
    expect(await html(content, 'albums/trip/index.html')).toContain('LIVE · 2:05');
    const result = await html(content, 'albums/trip/1/index.html');
    expect(result).toContain('aria-label="播放实况：旅行影像"');
    expect(result).toContain('muted=""');
    expect(result).toContain('loop=""');
    expect(result).not.toContain('autoPlay');
    expect(result).toContain('href="/uploads/original.heic" download=""');
    expect(result).toContain('href="/uploads/motion.mov" download=""');
  });

  it('按照片墙查看器及单张页的实际输出计算媒体依赖', () => {
    const before = fixture(video);
    for (const [key, value] of [
      ['videoUrl', '/uploads/new.mp4'],
      ['originalUrl', '/uploads/new.mov'],
    ] as const) {
      const after = structuredClone(before);
      after.albums[0].photos[0][key] = value;
      expect(changed(before, after)).toEqual(
        key === 'videoUrl'
          ? ['albums/index.html', 'albums/trip/1/index.html', 'albums/trip/index.html']
          : ['albums/trip/1/index.html'],
      );
    }
    const duration = fixture({ ...video, durationMs: 3000 });
    expect(changed(before, duration)).toEqual([
      'albums/index.html',
      'albums/trip/1/index.html',
      'albums/trip/index.html',
    ]);
    const live = fixture({ ...video, mediaType: 'live_photo', motionOriginalUrl: '/uploads/live.mov' });
    expect(changed(before, live)).toEqual(['albums/index.html', 'albums/trip/1/index.html', 'albums/trip/index.html']);
    const motion = structuredClone(live);
    motion.albums[0].photos[0].motionOriginalUrl = '/uploads/new-live.mov';
    expect(changed(live, motion)).toEqual(['albums/trip/1/index.html']);
  });
});
