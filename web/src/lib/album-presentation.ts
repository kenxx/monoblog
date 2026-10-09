/** url 是显示大图，动画可能使用动态原件；静态缩略图、视频播放和原件地址独立保留。 */
export interface AlbumMediaSource {
  url: string;
  thumbUrl?: string | null;
  mediaType?: 'image' | 'live_photo' | 'video';
  originalUrl?: string;
  videoUrl?: string;
  motionOriginalUrl?: string;
  durationMs?: number | null;
  caption?: string;
}

export function albumMediaType(media: AlbumMediaSource): 'image' | 'live_photo' | 'video' {
  return media.mediaType ?? 'image';
}

function stillImageUrl(url: string | null | undefined): string | null {
  const value = url?.trim();
  if (!value || /\.(?:gif|apng|mp4|mov|webm|m4v)(?:[?#]|$)/i.test(value)) return null;
  return value;
}

/** 封面保留静态大图的画质；动画原件才回退到上传时生成的静态帧。 */
export function albumMediaCoverUrl(media: AlbumMediaSource): string | null {
  // 动态 PNG/WebP 的 url 与原件一致；正常图片使用另外生成的大图。
  const animatedOriginal = media.originalUrl === media.url && /\.(?:png|webp)(?:[?#]|$)/i.test(media.url);
  return (!animatedOriginal ? stillImageUrl(media.url) : null) || stillImageUrl(media.thumbUrl);
}

/** 缩略图由上传管线生成静态帧；缺失时沿用封面的静态图片回退策略。 */
export function albumMediaPreviewUrl(media: AlbumMediaSource): string | null {
  return stillImageUrl(media.thumbUrl) || albumMediaCoverUrl(media);
}

/** 没有静态帧的旧媒体仍有稳定占位，但不能把占位当作可保存的封面地址。 */
export const albumMediaPlaceholder = `data:image/svg+xml,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="240" viewBox="0 0 320 240"><rect width="320" height="240" fill="#e5e5e5"/><path d="M100 170l40-45 25 25 20-20 35 40z" fill="#a3a3a3"/><circle cx="190" cy="85" r="16" fill="#a3a3a3"/></svg>',
)}`;

export function albumMediaLabel(media: AlbumMediaSource): string {
  const kind = albumMediaType(media);
  return kind === 'video' ? '视频' : kind === 'live_photo' ? '实况照片' : '图片';
}

export function albumMediaDuration(durationMs: number | null | undefined): string {
  if (durationMs == null || !Number.isFinite(durationMs) || durationMs < 0) return '';
  const seconds = Math.floor(durationMs / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

export function albumMediaDownloads(media: AlbumMediaSource): { url: string; label: string }[] {
  if (albumMediaType(media) === 'video') {
    const url = media.originalUrl || media.videoUrl;
    return url ? [{ url, label: '下载视频原件' }] : [];
  }
  const downloads = [{ url: media.originalUrl || media.url, label: '下载原图' }];
  if (albumMediaType(media) === 'live_photo') {
    const url = media.motionOriginalUrl || media.videoUrl;
    if (url) downloads.push({ url, label: '下载实况视频原件' });
  }
  return downloads;
}
