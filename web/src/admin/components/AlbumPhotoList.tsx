import { IconPencil, IconTrash } from '@tabler/icons-react';
import {
  albumMediaDuration,
  albumMediaLabel,
  albumMediaPlaceholder,
  albumMediaPreviewUrl,
} from '../../lib/album-presentation';
import type { PhotoDto } from '../api/client';
import { photoDate } from '../lib/photo-date';
import { photoMedia } from '../lib/photo-presentation';
import { ManagementItemMeta, ManagementItemTitle, ManagementRowActions } from './ManagementPage';
import { ThumbnailPreview } from './ThumbnailPreview';
import { Btn, List, ListItem } from './ui';

export function AlbumPhotoList({
  photos,
  disabled = false,
  onView,
  onEdit,
  onDelete,
}: {
  photos: readonly PhotoDto[];
  disabled?: boolean;
  onView: (photo: PhotoDto) => void;
  onEdit: (photo: PhotoDto) => void;
  onDelete: (photo: PhotoDto) => void;
}) {
  return (
    <List aria-label="相册照片列表">
      {photos.map((photo) => {
        const date = photoDate(photo);
        const name = photo.caption || `照片 ${photo.id}`;
        const kind = albumMediaLabel(photoMedia(photo));
        const duration = albumMediaDuration(photo.duration_ms);
        const poster = albumMediaPreviewUrl(photoMedia(photo)) || albumMediaPlaceholder;
        return (
          <ListItem key={photo.id} className="flex flex-col items-start gap-3 sm:flex-row sm:items-center">
            <div className="flex min-w-0 w-full flex-1 items-center gap-3">
              <ThumbnailPreview src={poster} alt={name} disabled={disabled}>
                <Btn
                  variant="ghost"
                  aria-label={`查看${kind}：${name}`}
                  disabled={disabled}
                  className="h-14 w-20 overflow-hidden rounded-lg border-0 p-0"
                  onClick={() => onView(photo)}
                >
                  <img src={poster} alt={name} loading="lazy" className="h-full w-full object-cover" />
                </Btn>
              </ThumbnailPreview>
              <div className="min-w-0 flex-1">
                <ManagementItemTitle>
                  {date.dateTime ? <time dateTime={date.dateTime}>{date.text}</time> : date.text}
                </ManagementItemTitle>
                <ManagementItemMeta className="truncate">
                  {name} · {kind}
                  {duration && ` ${duration}`}
                  {date.label && ` · ${date.label}`}
                </ManagementItemMeta>
              </div>
            </div>
            <ManagementRowActions>
              <Btn size="sm" icon={<IconPencil size={16} />} disabled={disabled} onClick={() => onEdit(photo)}>
                编辑
              </Btn>
              <Btn
                size="sm"
                variant="danger"
                icon={<IconTrash size={16} />}
                disabled={disabled}
                onClick={() => onDelete(photo)}
              >
                删除
              </Btn>
            </ManagementRowActions>
          </ListItem>
        );
      })}
    </List>
  );
}
