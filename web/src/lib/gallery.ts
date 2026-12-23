import { albumMediaCoverUrl, albumMediaLabel, albumMediaPreviewUrl, albumMediaType } from './album-presentation';
import type { ContentAlbum, ContentPhoto } from './content';
import { publicPhotoLocation } from './photo-inspector/location-registry';

export interface GalleryPhoto {
  href: string;
  photo: ContentPhoto;
  albumSlug?: string;
}
export const RECENT_GALLERY_LIMIT = 48;

export function photoDate(value: string | null): string | null {
  if (!value || !/^\d{4}-\d{2}-\d{2}/.test(value) || !Number.isFinite(Date.parse(value))) return null;
  return value.slice(0, 10);
}

export function orderedAlbumPhotos(album: ContentAlbum): GalleryPhoto[] {
  const prefix = `/albums/${encodeURIComponent(album.slug)}`;
  return [...album.photos]
    .sort((a, b) => a.sortOrder - b.sortOrder || a.id - b.id)
    .map((photo) => ({ href: `${prefix}/${photo.id}/`, photo, albumSlug: album.slug }));
}

/** Unknown capture times stay last rather than appearing as recent uploads. */
export function recentGalleryPhotos(albums: ContentAlbum[]): GalleryPhoto[] {
  return albums
    .flatMap(orderedAlbumPhotos)
    .sort((a, b) => {
      const dateA = photoDate(a.photo.takenAt) ?? '';
      const dateB = photoDate(b.photo.takenAt) ?? '';
      return dateB.localeCompare(dateA) || b.photo.id - a.photo.id;
    })
    .slice(0, RECENT_GALLERY_LIMIT);
}

export function groupGalleryPhotos(photos: GalleryPhoto[]) {
  const groups = new Map<string, GalleryPhoto[]>();
  for (const item of photos) {
    const month = photoDate(item.photo.takenAt)?.slice(0, 7) ?? '';
    const group = groups.get(month);
    if (group) group.push(item);
    else groups.set(month, [item]);
  }
  return [...groups].map(([month, items]) => ({ month, items }));
}

export function galleryCover(album: ContentAlbum): string | null {
  return (
    (album.coverUrl && albumMediaPreviewUrl({ url: album.coverUrl })) ||
    (album.photos[0] ? albumMediaPreviewUrl(album.photos[0]) : null)
  );
}

/** Use the original still for the hero when the saved cover points to its thumbnail. */
export function galleryHeroCover(album: ContentAlbum): string | null {
  const selected = album.coverUrl
    ? album.photos.find((photo) => photo.url === album.coverUrl || photo.thumbUrl === album.coverUrl)
    : album.photos[0];
  return (selected && albumMediaCoverUrl(selected)) || galleryCover(album);
}

export function galleryIndexCover(albums: ContentAlbum[], articleCover?: string | null): string | null {
  return albums.map(galleryHeroCover).find(Boolean) || articleCover || null;
}

/** Exact data read by static tiles and their progressive viewer. */
export function galleryPhotoProjection({ href, photo, albumSlug }: GalleryPhoto) {
  return {
    href,
    location: albumSlug ? publicPhotoLocation(albumSlug, photo.id) : null,
    thumb: albumMediaPreviewUrl(photo),
    url: photo.url,
    original: albumMediaType(photo) === 'video' ? null : photo.originalUrl || photo.url,
    video: albumMediaType(photo) === 'image' ? null : photo.videoUrl || null,
    caption: photo.caption || `${albumMediaLabel(photo)} ${photo.id}`,
    date: photoDate(photo.takenAt),
    mediaType: albumMediaType(photo),
    durationMs: albumMediaType(photo) === 'image' ? null : (photo.durationMs ?? null),
  };
}
