import type { PhotoDto } from '../api/client';
import type { AlbumMediaSource } from '../../lib/album-presentation';

/** API 仍使用 snake_case；共享管理端和公开站的媒体展示使用 camelCase。 */
export function photoMedia(photo: PhotoDto): AlbumMediaSource {
  return {
    url: photo.url,
    thumbUrl: photo.thumb_url,
    caption: photo.caption,
    mediaType: photo.media_type ?? 'image',
    originalUrl: photo.original_url ?? '',
    videoUrl: photo.video_url ?? '',
    motionOriginalUrl: photo.motion_original_url ?? '',
    durationMs: photo.duration_ms ?? null,
  };
}
