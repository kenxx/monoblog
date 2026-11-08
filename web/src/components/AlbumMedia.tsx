import { albumMediaDuration, albumMediaType } from '../lib/album-presentation';
import type { AlbumMediaSource } from '../lib/album-presentation';

/** 网格和封面只使用静态 poster，不预加载视频。 */
export function AlbumMediaBadge({ media }: { media: AlbumMediaSource }) {
  const kind = albumMediaType(media);
  if (kind === 'image') return null;
  const duration = albumMediaDuration(media.durationMs);
  return (
    <span className="absolute bottom-2 left-2 rounded bg-black/75 px-2 py-1 text-xs font-medium text-white">
      {kind === 'live_photo' ? 'LIVE' : '▶ 视频'}
      {duration && ` · ${duration}`}
    </span>
  );
}

/** 原生播放器无需公开站客户端脚本；始终等待用户操作后才播放。 */
export function AlbumMedia({
  media,
  alt,
  className = '',
}: {
  media: AlbumMediaSource;
  alt: string;
  className?: string;
}) {
  const kind = albumMediaType(media);
  const mediaClass = `album-media-surface max-h-[80vh] w-full rounded-lg object-contain bg-neutral-100 dark:bg-neutral-900 ${className}`;
  if (kind === 'image' || !media.videoUrl) {
    return <img src={media.url} alt={alt} className={mediaClass} />;
  }
  return (
    <div>
      <video
        src={media.videoUrl}
        poster={media.url}
        controls
        playsInline
        preload="metadata"
        muted={kind === 'live_photo'}
        loop={kind === 'live_photo'}
        aria-label={kind === 'live_photo' ? `播放实况：${alt}` : `播放视频：${alt}`}
        className={mediaClass}
      >
        您的浏览器无法播放此视频，请下载原件查看。
      </video>
      {kind === 'live_photo' && (
        <p className="mt-2 text-center text-xs text-neutral-500">LIVE · 点击播放器的播放按钮查看实况</p>
      )}
    </div>
  );
}
