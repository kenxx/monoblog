import type { ContentPhoto } from '../src/lib/content.js';
import { albumMediaType } from '../src/lib/album-presentation.js';

/** 页面只缓存实际展示的媒体字段；poster 和播放/下载地址彼此独立。 */
export function albumGridPhoto(photo: ContentPhoto) {
  const mediaType = albumMediaType(photo);
  return {
    id: photo.id,
    thumb: photo.thumbUrl || photo.url,
    caption: photo.caption,
    mediaType,
    durationMs: mediaType === 'image' ? null : (photo.durationMs ?? null),
  };
}

export function albumDetailPhoto(photo: ContentPhoto) {
  const mediaType = albumMediaType(photo);
  return {
    id: photo.id,
    url: photo.url,
    caption: photo.caption,
    takenAt: photo.takenAt,
    mediaType,
    originalUrl: photo.originalUrl || (mediaType === 'video' ? photo.videoUrl || '' : photo.url),
    videoUrl: mediaType === 'image' ? '' : photo.videoUrl || '',
    motionOriginalUrl: mediaType === 'live_photo' ? photo.motionOriginalUrl || photo.videoUrl || '' : '',
  };
}
