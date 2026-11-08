import { IconCheck, IconRefresh } from '@tabler/icons-react';
import type { PhotoDto } from '../api/client';
import { AlbumMediaBadge } from '../../components/AlbumMedia';
import { photoMedia } from '../lib/photo-presentation';
import { albumMediaPlaceholder, albumMediaPreviewUrl } from '../../lib/album-presentation';
import { Btn, ErrorText } from './ui';

export interface AlbumCoverPickerProps {
  photos: PhotoDto[];
  value: number | null;
  onChange: (photoId: number) => void;
  loading?: boolean;
  error?: string;
  onRetry?: () => void;
  disabled?: boolean;
}

/** 只选择现有图片；视频、实况及动画均优先展示上传时生成的静态缩略图。 */
export function AlbumCoverPicker({
  photos,
  value,
  onChange,
  loading = false,
  error = '',
  onRetry,
  disabled = false,
}: AlbumCoverPickerProps) {
  const blocked = disabled || loading || !!error;
  return (
    <section aria-label="相册封面" className="space-y-2">
      <div className="text-sm font-medium text-neutral-700">相册封面</div>
      <p className="text-xs leading-5 text-neutral-500">
        从相册中选择图片，保存信息后生效。视频与实况照片使用静态预览。
      </p>
      <ErrorText message={error} />
      {error && onRetry && (
        <Btn size="sm" icon={<IconRefresh size={14} />} disabled={disabled} onClick={onRetry}>
          重试加载封面
        </Btn>
      )}
      {loading && (
        <p role="status" className="py-3 text-sm text-neutral-500">
          正在加载封面图片…
        </p>
      )}
      {!loading && !error && photos.length === 0 && (
        <p className="py-3 text-sm text-neutral-500">此相册暂无照片，上传后可选择封面。</p>
      )}
      {!loading && !error && photos.length > 0 && (
        <div className="grid max-h-72 grid-cols-3 gap-2 overflow-y-auto p-1">
          {photos.map((photo) => {
            const selected = value === photo.id;
            const label = photo.caption || `照片 ${photo.id}`;
            const poster = albumMediaPreviewUrl(photoMedia(photo));
            return (
              <Btn
                key={photo.id}
                aria-label={`选择封面：${label}`}
                aria-pressed={selected}
                disabled={blocked || !poster}
                title={!poster ? '缺少静态预览，无法选为封面' : undefined}
                className={`relative flex h-auto min-w-0 flex-col overflow-hidden p-0 ${selected ? 'ring-2 ring-neutral-700 ring-offset-2' : ''}`}
                onClick={() => {
                  if (!blocked && poster) onChange(photo.id);
                }}
              >
                <span className="relative block w-full">
                  <img
                    src={poster || albumMediaPlaceholder}
                    alt={label}
                    loading="lazy"
                    className="aspect-square w-full object-cover"
                  />
                  <AlbumMediaBadge media={photoMedia(photo)} />
                  {selected && (
                    <span className="absolute right-1 top-1 rounded-full bg-neutral-900 p-1 text-white">
                      <IconCheck size={12} aria-hidden="true" />
                    </span>
                  )}
                </span>
                <span className="block w-full truncate px-1.5 py-1.5 text-xs">{label}</span>
              </Btn>
            );
          })}
        </div>
      )}
    </section>
  );
}
