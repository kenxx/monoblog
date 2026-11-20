import { Layout } from '../components/Layout';
import { AlbumMedia, AlbumMediaBadge } from '../components/AlbumMedia';
import { albumMediaDownloads, albumMediaType } from '../lib/album-presentation';
import { articleGalleryInfo } from '../lib/article-images';
import type { ContentAlbum, ContentPage, ContentPhoto, SiteInfo } from '../lib/content';

/** 相册索引：封面 + 册名 + 张数。 */
export function AlbumIndexPage({
  site,
  navPages,
  albums,
  articleImages,
}: {
  site: SiteInfo;
  navPages: ContentPage[];
  albums: ContentAlbum[];
  articleImages?: { count: number; coverUrl: string | null };
}) {
  const articleAlbum = articleImages && articleImages.count > 0 ? articleImages : null;
  const gallery = articleGalleryInfo(site);
  return (
    <Layout site={site} navPages={navPages} currentPath="/albums/">
      <h1 className="mb-6 text-2xl font-bold tracking-tight">相册</h1>
      {albums.length === 0 && !articleAlbum ? (
        <p className="text-neutral-500">还没有相册。</p>
      ) : (
        <ul className="grid grid-cols-2 gap-4 sm:grid-cols-3">
          {articleAlbum && (
            <li>
              <a href="/article-images/" className="group block">
                <div className="aspect-square overflow-hidden rounded-lg bg-neutral-100 dark:bg-neutral-900">
                  {articleAlbum.coverUrl ? (
                    <img
                      src={articleAlbum.coverUrl}
                      alt={gallery.name}
                      loading="lazy"
                      className="h-full w-full object-cover transition group-hover:scale-105"
                    />
                  ) : (
                    <div className="flex h-full w-full items-center justify-center text-sm text-neutral-400">
                      文章中的图片
                    </div>
                  )}
                </div>
                <p className="mt-2 font-medium group-hover:underline">{gallery.name}</p>
                {gallery.description && <p className="mt-1 text-sm text-neutral-500">{gallery.description}</p>}
                <p className="text-sm text-neutral-500">{articleAlbum.count} 张 · 来自文章</p>
              </a>
            </li>
          )}
          {albums.map((a) => {
            const cover = a.coverUrl || a.photos[0]?.thumbUrl || a.photos[0]?.url;
            return (
              <li key={a.id}>
                <a href={`/albums/${encodeURIComponent(a.slug)}/`} className="group block">
                  <div className="aspect-square overflow-hidden rounded-lg bg-neutral-100 dark:bg-neutral-900">
                    {cover ? (
                      <img
                        src={cover}
                        alt={a.name}
                        loading="lazy"
                        className="h-full w-full object-cover transition group-hover:scale-105"
                      />
                    ) : (
                      <div className="flex h-full w-full items-center justify-center text-sm text-neutral-400">
                        暂无照片
                      </div>
                    )}
                  </div>
                  <p className="mt-2 font-medium group-hover:underline">{a.name}</p>
                  {a.description && <p className="mt-1 text-sm text-neutral-500">{a.description}</p>}
                  <p className="text-sm text-neutral-500">{a.photoCount} 张</p>
                </a>
              </li>
            );
          })}
        </ul>
      )}
    </Layout>
  );
}

function sortedPhotos(album: ContentAlbum): ContentPhoto[] {
  return [...album.photos].sort((a, b) => a.sortOrder - b.sortOrder || a.id - b.id);
}

/** 相册内网格页。 */
export function AlbumPage({ site, navPages, album }: { site: SiteInfo; navPages: ContentPage[]; album: ContentAlbum }) {
  const photos = sortedPhotos(album);
  return (
    <Layout site={site} navPages={navPages}>
      <p className="text-sm text-neutral-500">
        <a href="/albums/" className="hover:underline">
          相册
        </a>{' '}
        /
      </p>
      <h1 className="mb-2 mt-1 text-2xl font-bold tracking-tight">{album.name}</h1>
      {album.description && <p className="mb-6 text-neutral-500">{album.description}</p>}
      {photos.length === 0 ? (
        <p className="text-neutral-500">这个相册还没有照片。</p>
      ) : (
        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          {photos.map((p) => (
            <li key={p.id}>
              <a
                href={`/albums/${encodeURIComponent(album.slug)}/${p.id}/`}
                className="relative block overflow-hidden rounded-lg bg-neutral-100 dark:bg-neutral-900"
              >
                <img
                  src={p.thumbUrl || p.url}
                  alt={p.caption || `照片 ${p.id}`}
                  loading="lazy"
                  className="aspect-square h-full w-full object-cover transition hover:scale-105"
                />
                <AlbumMediaBadge media={p} />
              </a>
            </li>
          ))}
        </ul>
      )}
    </Layout>
  );
}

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
  const date = photo.takenAt ? photo.takenAt.slice(0, 10) : '';
  return (
    <Layout site={site} navPages={navPages}>
      <p className="text-sm text-neutral-500">
        <a href="/albums/" className="hover:underline">
          相册
        </a>{' '}
        /{' '}
        <a href={`/albums/${encodeURIComponent(album.slug)}/`} className="hover:underline">
          {album.name}
        </a>
      </p>
      <figure className="mt-4">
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
