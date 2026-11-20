import {
  IconArrowLeft,
  IconArrowRight,
  IconCamera,
  IconChevronLeft,
  IconChevronRight,
  IconLayoutGrid,
  IconInfoCircle,
  IconMaximize,
  IconX,
} from '@tabler/icons-react';
import { AlbumMediaBadge } from '../components/AlbumMedia';
import { Layout } from '../components/Layout';
import { PhotoInspector } from '../components/PhotoInspector';
import { articleGalleryInfo } from '../lib/article-images';
import { albumMediaPlaceholder } from '../lib/album-presentation';
import {
  galleryCover,
  galleryHeroCover,
  galleryIndexCover,
  galleryPhotoProjection,
  groupGalleryPhotos,
  orderedAlbumPhotos,
  recentGalleryPhotos,
} from '../lib/gallery';
import type { GalleryPhoto } from '../lib/gallery';
import type { ContentAlbum, ContentPage, SiteInfo } from '../lib/content';

function GalleryHero({
  title,
  description,
  cover,
  stats,
  back,
}: {
  title: string;
  description: string;
  cover: string | null;
  stats: string;
  back?: boolean;
}) {
  return (
    <header className="gallery-hero">
      {cover && <img src={cover} alt="" aria-hidden="true" fetchPriority="high" />}
      <div className="gallery-hero-copy">
        {back && (
          <a href="/albums/" className="gallery-back">
            <IconArrowLeft size={17} aria-hidden="true" /> 所有相册
          </a>
        )}
        <p className="gallery-kicker">
          <IconCamera size={15} aria-hidden="true" /> {back ? 'THE COLLECTION' : 'PHOTO JOURNAL'}
        </p>
        <h1>{title}</h1>
        <p>{description}</p>
        <span className="gallery-hero-stat">{stats}</span>
      </div>
    </header>
  );
}

function GalleryCollections({
  albums,
  articleImages,
  site,
}: {
  albums: ContentAlbum[];
  articleImages?: { count: number; coverUrl: string | null };
  site: SiteInfo;
}) {
  const gallery = articleGalleryInfo(site);
  const items = albums.map((album) => ({
    href: `/albums/${encodeURIComponent(album.slug)}/`,
    name: album.name,
    description: album.description,
    count: `${album.photoCount} 张`,
    cover: galleryCover(album),
  }));
  if (articleImages?.count)
    items.unshift({
      href: '/article-images/',
      name: gallery.name,
      description: gallery.description,
      count: `${articleImages.count} 张 · 来自文章`,
      cover: articleImages.coverUrl,
    });
  if (!items.length) return null;
  return (
    <section aria-labelledby="gallery-collections-title" className="gallery-collections">
      <h2 id="gallery-collections-title">
        <IconLayoutGrid size={18} aria-hidden="true" /> 相册合集
      </h2>
      <ul>
        {items.map(({ href, name, description, count, cover }) => (
          <li key={href}>
            <a href={href} title={description || undefined}>
              {cover ? (
                <img src={cover} alt="" loading="lazy" decoding="async" />
              ) : (
                <span className="gallery-collection-placeholder" aria-hidden="true">
                  <IconCamera size={16} />
                </span>
              )}
              <span className="gallery-collection-copy">
                <strong>{name}</strong>
                {description && <span className="gallery-collection-description">{description}</span>}
                <small>{count}</small>
              </span>
              <IconArrowRight size={16} aria-hidden="true" />
            </a>
          </li>
        ))}
      </ul>
    </section>
  );
}

function GalleryTile({ item, eager }: { item: GalleryPhoto; eager: boolean }) {
  const projected = galleryPhotoProjection(item);
  return (
    <li>
      <a
        href={item.href}
        className="gallery-tile"
        data-gallery-photo=""
        data-full={projected.url}
        data-original={projected.original ?? undefined}
        data-duration={projected.durationMs ?? undefined}
        data-video={projected.video ?? undefined}
        data-kind={projected.mediaType}
        data-title={projected.caption}
        data-date={projected.date ?? undefined}
        data-location={projected.location ? JSON.stringify(projected.location) : undefined}
      >
        <div className="gallery-tile-media">
          <img
            src={projected.thumb || albumMediaPlaceholder}
            alt=""
            loading={eager ? 'eager' : 'lazy'}
            decoding="async"
          />
          <AlbumMediaBadge media={item.photo} />
        </div>
        <span className="gallery-tile-caption">
          <strong>{projected.caption}</strong>
          {projected.date && <time dateTime={projected.date}>{projected.date.slice(5).replace('-', ' / ')}</time>}
        </span>
      </a>
    </li>
  );
}

function GalleryViewer() {
  return (
    <dialog className="gallery-viewer" aria-labelledby="gallery-viewer-title" data-gallery-viewer="">
      <div className="gallery-viewer-shell">
        <div className="gallery-workbench">
          <header className="gallery-workbench-toolbar">
            <div className="gallery-workbench-identity">
              <span className="gallery-workbench-mark" aria-hidden="true">
                <IconCamera size={15} stroke={1.6} />
              </span>
              <div className="gallery-workbench-heading">
                <p>
                  数码暗房 <span aria-hidden="true">/ DARKROOM</span>
                </p>
                <h2 id="gallery-viewer-title" data-gallery-title="" />
              </div>
            </div>
            <div className="gallery-viewer-actions">
              <button
                type="button"
                data-gallery-info=""
                aria-label="媒体信息"
                aria-controls="gallery-viewer-info"
                aria-expanded="false"
              >
                <IconInfoCircle size={19} aria-hidden="true" />
              </button>
              <button type="button" data-gallery-zoom="" aria-label="放大照片" aria-pressed="false">
                <IconMaximize size={17} aria-hidden="true" />
              </button>
              <button type="button" autoFocus data-gallery-close="" aria-label="关闭看图">
                <IconX size={20} aria-hidden="true" />
              </button>
            </div>
          </header>
          <div className="gallery-viewer-body">
            <button type="button" data-gallery-prev="" aria-label="上一张">
              <IconChevronLeft size={23} aria-hidden="true" />
            </button>
            <div className="gallery-viewer-media" data-gallery-media="" />
            <button type="button" data-gallery-next="" aria-label="下一张">
              <IconChevronRight size={23} aria-hidden="true" />
            </button>
          </div>
          <footer className="gallery-workbench-rail">
            <div className="gallery-workbench-status">
              <span>
                <span className="gallery-status-dot" aria-hidden="true" />{' '}
                <span data-gallery-count="" aria-live="polite" />
              </span>
              <time data-gallery-date="" />
              <a data-gallery-detail="" href="/albums/">
                查看单张页面 <IconArrowRight size={14} aria-hidden="true" />
              </a>
            </div>
            <div className="gallery-filmstrip" data-gallery-filmstrip="" role="group" aria-label="相册缩略图" hidden />
          </footer>
        </div>
        <PhotoInspector id="gallery-viewer-info" hidden />
      </div>
    </dialog>
  );
}

function GalleryWall({ photos, timeline }: { photos: GalleryPhoto[]; timeline: boolean }) {
  return (
    <section aria-label={timeline ? '最近照片' : '相册照片'} data-gallery-wall="" className="gallery-wall">
      {timeline && <h2>最近照片</h2>}
      {(timeline ? groupGalleryPhotos(photos) : [{ month: '', items: photos }]).map(({ month, items }, index) => (
        <section key={month} className="gallery-month" aria-label={month || undefined}>
          {timeline && <h3>{month ? <time dateTime={month}>{month.replace('-', ' / ')}</time> : '未标注日期'}</h3>}
          <ul className="gallery-masonry">
            {items.map((item, itemIndex) => (
              <GalleryTile key={item.href} item={item} eager={index === 0 && itemIndex < 5} />
            ))}
          </ul>
        </section>
      ))}
      <GalleryViewer />
    </section>
  );
}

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
  const photos = recentGalleryPhotos(albums);
  const albumCount = albums.length + (articleImages?.count ? 1 : 0);
  const count = albums.reduce((sum, album) => sum + album.photoCount, 0) + (articleImages?.count ?? 0);
  const cover = galleryIndexCover(albums, articleImages?.coverUrl);
  return (
    <Layout site={site} navPages={navPages} currentPath="/albums/" gallery>
      <GalleryHero title="相册" description="用照片记录日常。" cover={cover} stats={`${albumCount} 册 · ${count} 张`} />
      <GalleryCollections albums={albums} articleImages={articleImages} site={site} />
      {photos.length > 0 ? (
        <GalleryWall photos={photos} timeline />
      ) : (
        <p className="gallery-empty">{albumCount ? '可以从上方打开相册。' : '还没有相册。'}</p>
      )}
    </Layout>
  );
}

export function AlbumPage({ site, navPages, album }: { site: SiteInfo; navPages: ContentPage[]; album: ContentAlbum }) {
  const photos = orderedAlbumPhotos(album);
  return (
    <Layout site={site} navPages={navPages} currentPath="/albums/" gallery>
      <GalleryHero
        title={album.name}
        description={album.description}
        cover={galleryHeroCover(album)}
        stats={`${album.photoCount} 张`}
        back
      />
      {photos.length ? (
        <GalleryWall photos={photos} timeline={false} />
      ) : (
        <p className="gallery-empty">这个相册还没有照片。</p>
      )}
    </Layout>
  );
}
