export { AlbumIndexPage, AlbumPage } from './GalleryPages';
import { Layout } from '../components/Layout';
import { PhotoInspector } from '../components/PhotoInspector';
import { AlbumMedia } from '../components/AlbumMedia';
import { albumMediaDownloads, albumMediaType } from '../lib/album-presentation';
import type { ContentAlbum, ContentPage, ContentPhoto, SiteInfo } from '../lib/content';
import { publicPhotoLocation } from '../lib/photo-inspector/location-registry';

/** 单张大图页：说明、时间、上下张导航。 */
export function PhotoPage({
  site,
  navPages,
  album,
  photo,
  prev,
  next,
}: {
  site: SiteInfo;
  navPages: ContentPage[];
  album: ContentAlbum;
  photo: ContentPhoto;
  prev: ContentPhoto | null;
  next: ContentPhoto | null;
}) {
  const location = publicPhotoLocation(album.slug, photo.id);
  const date = photo.takenAt ? photo.takenAt.slice(0, 10) : '';
  return (
    <Layout site={site} navPages={navPages} currentPath="/albums/" gallery>
      <p className="text-sm text-neutral-500">
        <a href="/albums/" className="hover:underline">
          相册
        </a>{' '}
        /{' '}
        <a href={`/albums/${encodeURIComponent(album.slug)}/`} className="hover:underline">
          {album.name}
        </a>
      </p>
      <div
        className="gallery-single"
        data-gallery-single=""
        data-kind={albumMediaType(photo)}
        data-full={photo.url}
        data-original={albumMediaType(photo) === 'video' ? undefined : photo.originalUrl || photo.url}
        data-date={date || undefined}
        data-location={location ? JSON.stringify(location) : undefined}
        data-duration={albumMediaType(photo) === 'image' ? undefined : (photo.durationMs ?? undefined)}
      >
        <figure className="mx-auto mt-4 max-w-5xl">
          {albumMediaType(photo) === 'image' ? (
            <a href={photo.url} title="查看大图">
              <AlbumMedia media={photo} alt={photo.caption || `照片 ${photo.id}`} />
            </a>
          ) : (
            <AlbumMedia media={photo} alt={photo.caption || `照片 ${photo.id}`} />
          )}
          {(photo.caption || date) && (
            <figcaption className="mt-3 text-center text-sm text-neutral-500">
              {photo.caption}
              {photo.caption && date && ' · '}
              {date && <time dateTime={photo.takenAt ?? ''}>{date}</time>}
            </figcaption>
          )}
          <div className="mt-3 flex flex-wrap justify-center gap-4 text-sm">
            {albumMediaDownloads(photo).map((download) => (
              <a
                key={download.label}
                href={download.url}
                download
                className="text-sky-700 hover:underline dark:text-sky-400"
              >
                {download.label}
              </a>
            ))}
          </div>
        </figure>
        <PhotoInspector id="gallery-single-info" hidden />
      </div>
      <nav className="mt-8 flex items-center justify-between text-sm" aria-label="照片导航">
        {prev ? (
          <a
            href={`/albums/${encodeURIComponent(album.slug)}/${prev.id}/`}
            className="text-sky-700 hover:underline dark:text-sky-400"
          >
            ← 上一张
          </a>
        ) : (
          <span />
        )}
        {next ? (
          <a
            href={`/albums/${encodeURIComponent(album.slug)}/${next.id}/`}
            className="text-sky-700 hover:underline dark:text-sky-400"
          >
            下一张 →
          </a>
        ) : (
          <span />
        )}
      </nav>
    </Layout>
  );
}
