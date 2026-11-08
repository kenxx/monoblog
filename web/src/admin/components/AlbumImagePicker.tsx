import { useEffect, useRef, useState } from 'react';
import { IconPhoto } from '@tabler/icons-react';
import { adminApi } from '../api/client';
import type { AlbumDto, PhotoDto } from '../api/client';
import { Dialog } from './Dialog';
import { Btn, ErrorText, Field, Select } from './ui';
import { AlbumMediaBadge } from '../../components/AlbumMedia';
import { photoMedia } from '../lib/photo-presentation';
import { albumMediaCoverUrl, albumMediaPlaceholder, albumMediaPreviewUrl } from '../../lib/album-presentation';

/** 复用相册图片地址，不重复上传；切换相册时忽略旧请求。 */
export function AlbumImagePicker({ onSelect, onClose }: { onSelect: (url: string) => void; onClose: () => void }) {
  const [albums, setAlbums] = useState<AlbumDto[]>([]);
  const [album, setAlbum] = useState('');
  const [photos, setPhotos] = useState<PhotoDto[]>([]);
  const [albumsLoading, setAlbumsLoading] = useState(true);
  const [albumsReady, setAlbumsReady] = useState(false);
  const [photosLoading, setPhotosLoading] = useState(false);
  const loading = albumsLoading || photosLoading;
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const request = useRef(0);
  useEffect(() => {
    let alive = true;
    setAlbumsLoading(true);
    adminApi
      .listAlbums()
      .then(({ albums }) => {
        if (alive) {
          setAlbums(albums);
          setAlbum((current) =>
            albums.some((item) => String(item.id) === current) ? current : String(albums[0]?.id ?? ''),
          );
          setAlbumsReady(true);
        }
      })
      .catch((error) => {
        if (alive) setError(error instanceof Error ? error.message : '相册加载失败');
      })
      .finally(() => {
        if (alive) setAlbumsLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [retry]);
  useEffect(() => {
    const version = ++request.current;
    setPhotos([]);
    if (!albumsReady || !album) {
      setPhotosLoading(false);
      return;
    }
    setPhotosLoading(true);
    setError('');
    adminApi
      .listPhotos(Number(album))
      .then(({ photos }) => {
        if (version === request.current) setPhotos(photos);
      })
      .catch((error) => {
        if (version === request.current) setError(error instanceof Error ? error.message : '图片加载失败');
      })
      .finally(() => {
        if (version === request.current) setPhotosLoading(false);
      });
    return () => {
      ++request.current;
    };
  }, [album, albumsReady]);
  return (
    <Dialog title="从相册选择封面" onClose={onClose}>
      <div className="space-y-4">
        <Field label="相册">
          <Select value={album} disabled={albumsLoading} onChange={(event) => setAlbum(event.target.value)}>
            <option value="">选择相册</option>
            {albums.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name}
              </option>
            ))}
          </Select>
        </Field>
        <ErrorText message={error} />
        {error && (
          <Btn
            onClick={() => {
              ++request.current;
              setPhotos([]);
              setPhotosLoading(false);
              setAlbumsReady(false);
              setAlbumsLoading(true);
              setError('');
              setRetry((value) => value + 1);
            }}
          >
            重试加载
          </Btn>
        )}
        {loading && (
          <p role="status" className="text-sm text-neutral-500">
            正在加载图片…
          </p>
        )}
        {!loading && !error && photos.length === 0 && (
          <p className="py-6 text-sm text-neutral-500">此相册暂无图片，请先在相册中上传。</p>
        )}
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          {photos.map((photo) => {
            const media = photoMedia(photo);
            const poster = albumMediaPreviewUrl(media);
            const cover = albumMediaCoverUrl(media);
            return (
              <Btn
                key={photo.id}
                className="flex h-auto flex-col overflow-hidden p-0"
                disabled={!cover}
                title={!cover ? '缺少静态预览，无法选为封面' : undefined}
                aria-label={`选用封面：${photo.caption || `图片 ${photo.id}`}`}
                onClick={() => {
                  if (cover) {
                    onSelect(cover);
                    onClose();
                  }
                }}
              >
                <span className="relative block w-full">
                  <img
                    src={poster || albumMediaPlaceholder}
                    alt={photo.caption || ''}
                    className="aspect-video w-full object-cover"
                  />
                  <AlbumMediaBadge media={media} />
                </span>
                <span className="flex w-full items-center gap-1 truncate px-2 py-2 text-xs">
                  <IconPhoto size={16} />
                  {photo.caption || `图片 ${photo.id}`}
                </span>
              </Btn>
            );
          })}
        </div>
      </div>
    </Dialog>
  );
}
