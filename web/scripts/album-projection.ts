import type { ContentPhoto } from '../src/lib/content.js';
import { albumMediaType } from '../src/lib/album-presentation.js';
import { publicPhotoLocation } from '../src/lib/photo-inspector/location-registry.js';

/** 页面只缓存实际展示的媒体字段；poster 和播放/下载地址彼此独立。 */
export function albumDetailPhoto(photo: ContentPhoto, albumSlug: string) {
  const mediaType = albumMediaType(photo);
  return {
    id: photo.id,
    location: publicPhotoLocation(albumSlug, photo.id),
    url: photo.url,
    caption: photo.caption,
    takenAt: photo.takenAt,
    durationMs: mediaType === 'image' ? null : (photo.durationMs ?? null),
    mediaType,
    originalUrl: photo.originalUrl || (mediaType === 'video' ? photo.videoUrl || '' : photo.url),
    videoUrl: mediaType === 'image' ? '' : photo.videoUrl || '',
    motionOriginalUrl: mediaType === 'live_photo' ? photo.motionOriginalUrl || photo.videoUrl || '' : '',
  };
}
