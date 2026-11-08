import { describe, expect, it } from 'vitest';
import { albumMediaCoverUrl, albumMediaPreviewUrl } from './album-presentation';

describe('静态相册预览地址', () => {
  it.each(['image', 'video', 'live_photo'] as const)('%s 使用生成的静态帧，保持播放和原件地址独立', (mediaType) => {
    expect(
      albumMediaPreviewUrl({
        url: '/original.gif',
        thumbUrl: '/thumb.webp',
        mediaType,
        videoUrl: '/movie.mp4',
        originalUrl: '/original.gif',
      }),
    ).toBe('/thumb.webp');
  });

  it('普通旧照片没有缩略图时回退图片地址', () => {
    expect(albumMediaPreviewUrl({ url: '/photo.jpg', thumbUrl: null })).toBe('/photo.jpg');
    expect(albumMediaPreviewUrl({ url: '/large.webp', originalUrl: '/original.webp', thumbUrl: '' })).toBe(
      '/large.webp',
    );
    expect(albumMediaPreviewUrl({ url: '/video-poster.webp', mediaType: 'video', videoUrl: '/movie.mp4' })).toBe(
      '/video-poster.webp',
    );
  });

  it.each(['/original.gif?version=2', '/original.APNG#frame', '/movie.mp4', '/movie.MOV', '/movie.webm'])(
    '缺少静态帧时拒绝 %s，避免缩略图或封面播放动画和视频',
    (url) => {
      expect(albumMediaPreviewUrl({ url })).toBeNull();
      expect(albumMediaPreviewUrl({ url, thumbUrl: url })).toBeNull();
    },
  );

  it.each(['png', 'webp'])('动态 %s 保留的原件不能成为缺失静态帧时的回退', (ext) => {
    const url = `/animated.${ext}`;
    expect(albumMediaPreviewUrl({ url, originalUrl: url })).toBeNull();
    expect(albumMediaPreviewUrl({ url, originalUrl: url, thumbUrl: '/still.webp' })).toBe('/still.webp');
  });

  it.each(['image', 'video', 'live_photo'] as const)('%s 封面保存静态大图，预览独立使用小图', (mediaType) => {
    const media = {
      url: '/large.webp',
      thumbUrl: '/thumb.webp',
      mediaType,
      originalUrl: '/original.jpg',
      videoUrl: '/motion.mp4',
    };
    expect(albumMediaCoverUrl(media)).toBe('/large.webp');
    expect(albumMediaPreviewUrl(media)).toBe('/thumb.webp');
  });

  it.each(['gif', 'apng', 'png', 'webp'])('动态 %s 封面回退静态帧，没有静态帧时禁止保存', (ext) => {
    const url = `/animation.${ext}?version=2`;
    const media = { url, originalUrl: url };
    expect(albumMediaCoverUrl(media)).toBeNull();
    expect(albumMediaCoverUrl({ ...media, thumbUrl: '/still.webp' })).toBe('/still.webp');
  });

  it('损坏的旧视频图片地址只在存在静态帧时可作为封面', () => {
    expect(albumMediaCoverUrl({ url: '/original.mov', mediaType: 'video' })).toBeNull();
    expect(albumMediaCoverUrl({ url: '/original.mov', thumbUrl: '/still.webp', mediaType: 'video' })).toBe(
      '/still.webp',
    );
  });
});
