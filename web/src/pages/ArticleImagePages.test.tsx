import { JSDOM } from 'jsdom';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ReactElement } from 'react';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_ARTICLE_GALLERY_DESCRIPTION,
  DEFAULT_ARTICLE_GALLERY_NAME,
  type ArticleImage,
} from '../lib/article-images';
import type { ContentAlbum, SiteInfo } from '../lib/content';
import { AlbumIndexPage } from './AlbumPages';
import { ArticleImageIndexPage, ArticleImagePage } from './ArticleImagePages';

const site: SiteInfo = {
  title: '测试博客',
  subtitle: '',
  cdnUrl: '',
  postsPerPage: 10,
  commentsDefault: false,
};

const image: ArticleImage = {
  id: 'first-image',
  url: 'https://cdn.example.test/photo.jpg',
  alt: '山间的日出',
  postId: 12,
  postSlug: '山中?游记#1',
  postTitle: '山中游记',
  publishedAt: '2026-10-04T01:00:00Z',
};

const next: ArticleImage = {
  ...image,
  id: 'next-image',
  postId: 23,
  postSlug: 'other-post',
  postTitle: '另一篇文章',
};

function document(element: ReactElement): Document {
  return new JSDOM(renderToStaticMarkup(element)).window.document;
}

describe('文章相册网格', () => {
  it('旧快照使用默认名称和说明，配置元信息在网格、详情与相册入口作为文本显示', () => {
    const legacy = document(<ArticleImageIndexPage site={site} navPages={[]} images={[]} />);
    expect(legacy.querySelector('h1')?.textContent).toBe(DEFAULT_ARTICLE_GALLERY_NAME);
    expect(legacy.querySelector('main')?.textContent).toContain(DEFAULT_ARTICLE_GALLERY_DESCRIPTION);
    const configured = {
      ...site,
      articleGalleryName: '<b>旅行影像</b>',
      articleGalleryDescription: '<img src=x onerror=alert(1)>我拍的风景',
    };
    const grid = document(<ArticleImageIndexPage site={configured} navPages={[]} images={[image]} />);
    const detail = document(<ArticleImagePage site={configured} navPages={[]} image={image} prev={null} next={null} />);
    const entry = document(
      <AlbumIndexPage site={configured} navPages={[]} albums={[]} articleImages={{ count: 1, coverUrl: image.url }} />,
    );
    expect(grid.querySelector('h1')?.textContent).toBe(configured.articleGalleryName);
    expect(detail.querySelector('main a[href="/article-images/"]')?.textContent).toBe(configured.articleGalleryName);
    const galleryLink = entry.querySelector('main a[href="/article-images/"]');
    expect(galleryLink?.textContent).toContain(configured.articleGalleryName);
    expect(galleryLink?.querySelector('img')?.getAttribute('alt')).toBe('');
    for (const dom of [grid, detail, entry]) {
      expect(dom.querySelectorAll('main b, main [onerror]')).toHaveLength(0);
      expect(dom.querySelectorAll('main img')).toHaveLength(dom === entry ? 2 : 1);
    }
    for (const dom of [grid, entry]) {
      expect(dom.querySelector('main')?.textContent).toContain(configured.articleGalleryDescription);
    }
  });

  it('显式空说明不恢复默认说明', () => {
    const configured = { ...site, articleGalleryDescription: '' };
    const dom = document(<ArticleImageIndexPage site={configured} navPages={[]} images={[]} />);
    expect(dom.querySelector('main')?.textContent).not.toContain(DEFAULT_ARTICLE_GALLERY_DESCRIPTION);
  });
  it('图片链接到大图页，显示文章来源和日期，并延迟加载图片', () => {
    const dom = document(<ArticleImageIndexPage site={site} navPages={[]} images={[image, next]} />);
    const photos = [...dom.querySelectorAll('main li img')];
    expect(photos).toHaveLength(2);
    expect(photos[0].getAttribute('src')).toBe(image.url);
    expect(photos[0].getAttribute('alt')).toBe(image.alt);
    expect(photos.every((photo) => photo.getAttribute('loading') === 'lazy')).toBe(true);
    expect(photos[0].closest('a')?.getAttribute('href')).toBe('/article-images/12/first-image/');
    expect(photos[1].closest('a')?.getAttribute('href')).toBe('/article-images/23/next-image/');
    expect(dom.querySelector(`a[href="/posts/${encodeURIComponent(image.postSlug)}/"]`)?.textContent).toBe(
      image.postTitle,
    );
    expect(dom.querySelector('main time')?.getAttribute('datetime')).toBe(image.publishedAt);
    expect(dom.querySelector('main time')?.textContent).toBe('2026-10-04');
    expect(dom.querySelectorAll('script')).toHaveLength(0);
  });

  it('没有图片时说明来源，并保留返回相册的入口', () => {
    const dom = document(<ArticleImageIndexPage site={site} navPages={[]} images={[]} />);
    expect(dom.querySelector('main')?.textContent).toContain('已发布的文章里还没有图片');
    expect(dom.querySelector('main a')?.getAttribute('href')).toBe('/albums/');
    expect(dom.querySelectorAll('main img')).toHaveLength(0);
  });

  it('图片标识作为单个 URL 路径段编码', () => {
    const reserved = { ...image, id: '图片?/#' };
    const dom = document(<ArticleImageIndexPage site={site} navPages={[]} images={[reserved]} />);
    expect(dom.querySelector('main img')?.closest('a')?.getAttribute('href')).toBe(
      `/article-images/12/${encodeURIComponent(reserved.id)}/`,
    );
  });
});

describe('文章图片大图页', () => {
  it('大图和说明、原文按钮、面包屑及下一张导航不依赖 JavaScript', () => {
    const dom = document(<ArticleImagePage site={site} navPages={[]} image={image} prev={null} next={next} />);
    expect(dom.querySelector('figure img')?.getAttribute('src')).toBe(image.url);
    expect(dom.querySelector('figure img')?.getAttribute('alt')).toBe(image.alt);
    expect(dom.querySelector('figcaption')?.textContent).toBe(image.alt);
    expect(dom.querySelector('main time')?.textContent).toBe('2026-10-04');
    const original = [...dom.querySelectorAll('main a')].find((link) => link.textContent?.includes('阅读原文'));
    expect(original?.getAttribute('href')).toBe(`/posts/${encodeURIComponent(image.postSlug)}/`);
    expect(dom.querySelector('main a[href="/article-images/"]')?.textContent).toBe('文章相册');
    const navigation = dom.querySelector('nav[aria-label="文章图片导航"]');
    expect(navigation?.textContent).not.toContain('上一张');
    expect(navigation?.querySelector('a')?.getAttribute('href')).toBe('/article-images/23/next-image/');
    expect(dom.querySelectorAll('script')).toHaveLength(0);
  });

  it('末张仅有上一张；缺少日期和说明时仍有文章来源和有效替代文本', () => {
    const last = { ...next, alt: '', publishedAt: null };
    const dom = document(<ArticleImagePage site={site} navPages={[]} image={last} prev={image} next={null} />);
    const navigation = dom.querySelector('nav[aria-label="文章图片导航"]');
    expect(navigation?.textContent).toContain('上一张');
    expect(navigation?.textContent).not.toContain('下一张');
    expect(navigation?.querySelector('a')?.getAttribute('href')).toBe('/article-images/12/first-image/');
    expect(dom.querySelector('figure img')?.getAttribute('alt')).toBe('另一篇文章的图片');
    expect(dom.querySelectorAll('main time, figcaption')).toHaveLength(0);
    expect(dom.querySelector('main')?.textContent).toContain('来自文章');
    expect(dom.querySelector('main')?.textContent).toContain('阅读原文');
  });

  it('标题和图片说明作为文本转义，图片 URL 保留在安全属性中', () => {
    const unsafe = {
      ...image,
      postTitle: '<script>alert("title")</script>',
      alt: '<img src=x onerror="alert(1)">',
      url: 'https://cdn.example.test/a.jpg?caption="quoted"&size=large',
    };
    const dom = document(<ArticleImagePage site={site} navPages={[]} image={unsafe} prev={null} next={null} />);
    expect(dom.querySelector('h1')?.textContent).toBe(unsafe.postTitle);
    expect(dom.querySelector('figcaption')?.textContent).toBe(unsafe.alt);
    expect(dom.querySelector('figure img')?.getAttribute('src')).toBe(unsafe.url);
    expect(dom.querySelectorAll('main img')).toHaveLength(1);
    expect(dom.querySelectorAll('script, [onerror]')).toHaveLength(0);
  });
});

describe('相册首页的文章相册入口', () => {
  it('自动相册与手动相册同时存在，封面、计数和链接正确', () => {
    const manual: ContentAlbum = {
      id: 2,
      slug: '手动?相册',
      name: '旅行相册',
      description: '山川与街景',
      coverUrl: null,
      photoCount: 0,
      photos: [],
    };
    const dom = document(
      <AlbumIndexPage site={site} navPages={[]} albums={[manual]} articleImages={{ count: 3, coverUrl: image.url }} />,
    );
    const automatic = dom.querySelector('main a[href="/article-images/"]');
    expect(automatic?.textContent).toContain('文章相册');
    expect(automatic?.textContent).toContain('3 张');
    expect(automatic?.querySelector('img')?.getAttribute('src')).toBe(image.url);
    expect(automatic?.querySelector('img')?.getAttribute('loading')).toBe('lazy');
    expect(dom.querySelector(`main a[href="/albums/${encodeURIComponent(manual.slug)}/"]`)?.textContent).toContain(
      '旅行相册',
    );
    expect(dom.querySelector(`main a[href="/albums/${encodeURIComponent(manual.slug)}/"]`)?.textContent).toContain(
      manual.description,
    );
  });

  it('自动相册无需手动相册；没有封面也保留入口', () => {
    const dom = document(
      <AlbumIndexPage site={site} navPages={[]} albums={[]} articleImages={{ count: 1, coverUrl: null }} />,
    );
    expect(dom.querySelector('main')?.textContent).not.toContain('还没有相册');
    expect(dom.querySelector('main a[href="/article-images/"]')?.textContent).toContain('1 张');
    expect(dom.querySelectorAll('main img')).toHaveLength(0);
  });

  it('零张图片不显示自动入口，保留原有空相册提示', () => {
    const dom = document(
      <AlbumIndexPage site={site} navPages={[]} albums={[]} articleImages={{ count: 0, coverUrl: null }} />,
    );
    expect(dom.querySelector('main')?.textContent).toContain('还没有相册');
    expect(dom.querySelector('main a[href="/article-images/"]')).toBeNull();
  });
});
