import { Layout } from '../components/Layout';
import { articleGalleryInfo, articleImageHref } from '../lib/article-images';
import type { ArticleImage } from '../lib/article-images';
import type { ContentPage, SiteInfo } from '../lib/content';

function originalHref(image: ArticleImage): string {
  return `/posts/${encodeURIComponent(image.postSlug)}/`;
}

function ArticleDate({ image }: { image: ArticleImage }) {
  return image.publishedAt ? <time dateTime={image.publishedAt}>{image.publishedAt.slice(0, 10)}</time> : null;
}

/** 已发布文章中的图片汇总，图片链接到保留文章来源的大图页。 */
export function ArticleImageIndexPage({
  site,
  navPages,
  images,
}: {
  site: SiteInfo;
  navPages: ContentPage[];
  images: ArticleImage[];
}) {
  const gallery = articleGalleryInfo(site);
  return (
    <Layout site={site} navPages={navPages}>
      <p className="text-sm text-neutral-500">
        <a href="/albums/" className="hover:underline">
          相册
        </a>{' '}
        /
      </p>
      <h1 className="mb-2 mt-1 text-2xl font-bold tracking-tight">{gallery.name}</h1>
      {gallery.description && <p className="mb-6 text-neutral-500">{gallery.description}</p>}
      {images.length === 0 ? (
        <p className="text-neutral-500">已发布的文章里还没有图片。</p>
      ) : (
        <ul className="grid grid-cols-2 gap-4 sm:grid-cols-3">
          {images.map((image) => (
            <li key={`${image.postId}/${image.id}`}>
              <a
                href={articleImageHref(image)}
                className="block overflow-hidden rounded-lg bg-neutral-100 dark:bg-neutral-900"
              >
                <img
                  src={image.url}
                  alt={image.alt || `${image.postTitle}的图片`}
                  loading="lazy"
                  className="aspect-square h-full w-full object-cover transition hover:scale-105"
                />
              </a>
              <a
                href={originalHref(image)}
                className="mt-2 block font-medium text-sky-700 hover:underline dark:text-sky-400"
              >
                {image.postTitle}
              </a>
              <p className="mt-1 text-sm text-neutral-500">
                <ArticleDate image={image} />
              </p>
            </li>
          ))}
        </ul>
      )}
    </Layout>
  );
}

/** 大图、文章来源与连续浏览导航均由静态 HTML 提供。 */
export function ArticleImagePage({
  site,
  navPages,
  image,
  prev,
  next,
}: {
  site: SiteInfo;
  navPages: ContentPage[];
  image: ArticleImage;
  prev: ArticleImage | null;
  next: ArticleImage | null;
}) {
  const gallery = articleGalleryInfo(site);
  return (
    <Layout site={site} navPages={navPages}>
      <p className="text-sm text-neutral-500">
        <a href="/albums/" className="hover:underline">
          相册
        </a>{' '}
        /{' '}
        <a href="/article-images/" className="hover:underline">
          {gallery.name}
        </a>
      </p>
      <h1 className="mt-1 text-2xl font-bold tracking-tight">{image.postTitle}</h1>
      <figure className="mt-4">
        <a href={image.url} title="查看原图">
          <img
            src={image.url}
            alt={image.alt || `${image.postTitle}的图片`}
            className="max-h-[80vh] w-full rounded-lg object-contain bg-neutral-100 dark:bg-neutral-900"
          />
        </a>
        {image.alt && <figcaption className="mt-3 text-center text-sm text-neutral-500">{image.alt}</figcaption>}
      </figure>
      <div className="mt-6 rounded-lg bg-neutral-100 p-4 dark:bg-neutral-900">
        <p className="text-sm text-neutral-500">
          来自文章：{' '}
          <a href={originalHref(image)} className="text-sky-700 hover:underline dark:text-sky-400">
            {image.postTitle}
          </a>
          {image.publishedAt && (
            <>
              {' · '}
              <ArticleDate image={image} />
            </>
          )}
        </p>
        <a
          href={originalHref(image)}
          className="mt-3 inline-block rounded-lg bg-sky-700 px-4 py-2 text-sm font-medium text-white hover:bg-sky-800"
        >
          阅读原文 →
        </a>
      </div>
      <nav className="mt-8 flex items-center justify-between text-sm" aria-label="文章图片导航">
        {prev ? (
          <a href={articleImageHref(prev)} className="text-sky-700 hover:underline dark:text-sky-400">
            ← 上一张
          </a>
        ) : (
          <span />
        )}
        {next ? (
          <a href={articleImageHref(next)} className="text-sky-700 hover:underline dark:text-sky-400">
            下一张 →
          </a>
        ) : (
          <span />
        )}
      </nav>
    </Layout>
  );
}
