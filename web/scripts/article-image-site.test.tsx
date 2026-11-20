import { describe, expect, it, vi } from 'vitest';
import type { SiteContent, ContentPost } from '../src/lib/content.js';
import {
  articleImageHref,
  DEFAULT_ARTICLE_GALLERY_NAME,
  DEFAULT_ARTICLE_GALLERY_DESCRIPTION,
} from '../src/lib/article-images.js';
import { JSDOM } from 'jsdom';
import { collectArticleImages } from './article-images.js';
import { planSite, type BuildOptions } from './site.js';

const post: ContentPost = {
  id: 1,
  slug: 'travel',
  title: '旅行',
  summary: '固定摘要',
  category: null,
  tags: [],
  contentMd: '![山](/uploads/media/mountain.jpg)\n\n![水](/uploads/media/lake.jpg)',
  coverUrl: '/uploads/media/mountain.jpg',
  commentsEnabled: false,
  publishedAt: '2026-10-02T00:00:00Z',
  updatedAt: '2026-10-03T00:00:00Z',
};
const content: SiteContent = {
  version: 2,
  generatedAt: '2026-10-04T00:00:00Z',
  site: {
    title: 'Blog',
    subtitle: '',
    cdnUrl: '',
    postsPerPage: 10,
    commentsDefault: false,
    articleGalleryEnabled: true,
  },
  posts: [post],
  pages: [],
  albums: [],
  categories: [],
  tags: [],
};
const options: BuildOptions = {
  baseUrl: 'https://blog.example.com',
  apiBase: '',
  assets: {
    styles: ['/assets/site.css'],
    comments: '/assets/comments.js',
    tableSort: '/assets/table.js',
    codeTools: '/assets/code.js',
    galleryViewer: '/assets/gallery.js',
  },
};
function changed(before: SiteContent, after: SiteContent): string[] {
  const previous = new Map(planSite(before, options).map((page) => [page.relPath, JSON.stringify(page.input)]));
  return planSite(after, options)
    .filter((page) => previous.get(page.relPath) !== JSON.stringify(page.input))
    .map((page) => page.relPath)
    .sort();
}

describe('文章相册页面计划和缓存依赖', () => {
  it.each(['articleGalleryName', 'articleGalleryDescription'] as const)(
    '元信息更新只使实际读取该字段的文章相册页面和入口失效：%s',
    async (key) => {
      const after = structuredClone(content);
      after.site[key] = key === 'articleGalleryName' ? '旅行影像' : '文章中的风景';
      const imagePaths = collectArticleImages(content.posts).map(
        (image) => `${articleImageHref(image).slice(1)}index.html`,
      );
      expect(changed(content, after)).toEqual(
        ['albums/index.html', 'article-images/index.html', ...(key === 'articleGalleryName' ? imagePaths : [])].sort(),
      );
      const grid = await planSite(after, options)
        .find((page) => page.relPath === 'article-images/index.html')!
        .render();
      const dom = new JSDOM(grid.html).window.document;
      expect(dom.querySelector('title')?.textContent).toBe(
        `${after.site.articleGalleryName ?? DEFAULT_ARTICLE_GALLERY_NAME} · Blog`,
      );
      expect(dom.querySelector('meta[name="description"]')?.getAttribute('content')).toBe(
        after.site.articleGalleryDescription ?? DEFAULT_ARTICLE_GALLERY_DESCRIPTION,
      );
    },
  );

  it('相册说明只影响缺少图片说明的大图meta，已有图片说明保持缓存', async () => {
    const before = structuredClone(content);
    before.posts[0].coverUrl = null;
    before.posts[0].contentMd = '![](/uploads/uncaptioned.png)\n\n![已说明](/uploads/captioned.png)';
    const images = collectArticleImages(before.posts);
    const after = structuredClone(before);
    after.site.articleGalleryDescription = '新相册说明';
    expect(changed(before, after)).toEqual(
      ['albums/index.html', 'article-images/index.html', `${articleImageHref(images[0]).slice(1)}index.html`].sort(),
    );
    for (const image of images) {
      const plan = planSite(after, options).find(
        (page) => page.relPath === `${articleImageHref(image).slice(1)}index.html`,
      )!;
      const dom = new JSDOM((await plan.render()).html).window.document;
      expect(dom.querySelector('meta[name="description"]')?.getAttribute('content')).toBe(
        image.alt || after.site.articleGalleryDescription,
      );
    }
  });

  it('隐藏时元信息变化不影响产物；开启但没有图片时只更新相册索引', () => {
    const hidden = structuredClone(content);
    hidden.site.articleGalleryEnabled = false;
    const renamed = structuredClone(hidden);
    renamed.site.articleGalleryName = '新名称';
    renamed.site.articleGalleryDescription = '新说明';
    expect(changed(hidden, renamed)).toEqual([]);
    hidden.site.articleGalleryEnabled = true;
    renamed.site.articleGalleryEnabled = true;
    hidden.posts = renamed.posts = [];
    expect(changed(hidden, renamed)).toEqual(['article-images/index.html']);
  });

  it('显式默认值与旧快照等价；普通相册说明进入入口及本册页面缓存', () => {
    const defaults = structuredClone(content);
    defaults.site.articleGalleryName = DEFAULT_ARTICLE_GALLERY_NAME;
    defaults.site.articleGalleryDescription = DEFAULT_ARTICLE_GALLERY_DESCRIPTION;
    expect(changed(content, defaults)).toEqual([]);
    const before = structuredClone(content);
    before.albums = [
      { id: 9, slug: 'manual', name: '手动相册', description: '原说明', coverUrl: null, photoCount: 0, photos: [] },
    ];
    const after = structuredClone(before);
    after.albums[0].description = '新说明';
    expect(changed(before, after)).toEqual(['albums/index.html', 'albums/manual/index.html']);
  });

  it('配置名称及说明在完整HTML标题、meta和面包屑中安全转义', async () => {
    const after = structuredClone(content);
    after.site.articleGalleryName = '<script>图库</script>';
    after.site.articleGalleryDescription = '"<img src=x onerror=alert(1)>说明';
    for (const plan of planSite(after, options).filter((page) => page.relPath.startsWith('article-images/'))) {
      const dom = new JSDOM((await plan.render()).html).window.document;
      expect(dom.querySelector('title')?.textContent).toContain(after.site.articleGalleryName);
      if (plan.relPath === 'article-images/index.html') {
        expect(dom.querySelector('main')?.textContent).toContain(after.site.articleGalleryDescription);
        expect(dom.querySelector('meta[name="description"]')?.getAttribute('content')).toBe(
          after.site.articleGalleryDescription,
        );
      }
      expect(dom.querySelectorAll('script, [onerror]')).toHaveLength(0);
    }
  });
  it.each(['missing', 'disabled'])('文章相册默认隐藏，不输出入口、索引、大图或sitemap路径：%s', async (mode) => {
    const hidden = structuredClone(content);
    if (mode === 'missing') delete hidden.site.articleGalleryEnabled;
    else hidden.site.articleGalleryEnabled = false;
    hidden.albums = [
      {
        id: 7,
        slug: 'manual',
        name: '手动相册',
        description: '',
        coverUrl: '/uploads/manual.png',
        photoCount: 0,
        photos: [],
      },
    ];
    const plans = planSite(hidden, options);
    expect(plans.some((page) => page.relPath.startsWith('article-images/'))).toBe(false);
    const entry = await plans.find((page) => page.relPath === 'albums/index.html')!.render();
    expect(entry.html).not.toContain('/article-images/');
    expect(entry.html).not.toContain('文章相册');
    expect(entry.html).toContain('href="/albums/manual/"');
    expect(plans.some((page) => page.relPath === 'albums/manual/index.html')).toBe(true);
    const sitemap = await plans.find((page) => page.relPath === 'sitemap.xml')!.render();
    expect(sitemap.html).not.toContain('/article-images/');
    expect(sitemap.html).toContain('https://blog.example.com/albums/manual/');
  });

  it('开关只更新相册入口、文章图片页面和sitemap，旧快照缺字段与关闭等价', () => {
    const hidden = structuredClone(content);
    hidden.site.articleGalleryEnabled = false;
    expect(changed(content, hidden)).toEqual(['albums/index.html', 'sitemap.xml']);
    const imagePaths = collectArticleImages(content.posts).map(
      (image) => `${articleImageHref(image).slice(1)}index.html`,
    );
    expect(changed(hidden, content)).toEqual(
      ['albums/index.html', 'article-images/index.html', ...imagePaths, 'sitemap.xml'].sort(),
    );
    const legacy = structuredClone(hidden);
    delete legacy.site.articleGalleryEnabled;
    expect(changed(hidden, legacy)).toEqual([]);
    const edited = structuredClone(hidden);
    edited.posts[0].contentMd += '\n\n![新图](/uploads/hidden.png)';
    expect(changed(hidden, edited)).toEqual(['posts/travel/index.html']);
  });

  it('封面正文去重，相册入口与大图原文链接均进入静态产物及 sitemap', async () => {
    const plans = planSite(content, options);
    const images = collectArticleImages([post]);
    expect(images).toHaveLength(2);
    const grid = await plans.find((page) => page.relPath === 'article-images/index.html')!.render();
    const entry = await plans.find((page) => page.relPath === 'albums/index.html')!.render();
    expect(grid.html).toContain(`href="${articleImageHref(images[0])}"`);
    expect(grid.html).toContain('href="/posts/travel/"');
    expect(entry.html).toContain('2 张 · 来自文章');
    for (const image of images) {
      const detail = await plans
        .find((page) => page.relPath === `${articleImageHref(image).slice(1)}index.html`)!
        .render();
      expect(detail.html).toContain('阅读原文');
      expect(detail.html).toContain('href="/posts/travel/"');
      expect(detail.html).not.toContain('<script');
    }
    const sitemap = await plans.find((page) => page.relPath === 'sitemap.xml')!.render();
    expect(sitemap.html).toContain('https://blog.example.com/article-images/');
    expect(sitemap.html).toContain(`https://blog.example.com${articleImageHref(images[0])}`);
  });

  it('页面计划只做图片提取，不执行完整 Markdown 渲染', () => {
    const markdown = vi.fn();
    planSite(content, options, markdown);
    expect(markdown).not.toHaveBeenCalled();
  });

  it('只改文字保留图片时只使文章缓存失效', () => {
    const after = structuredClone(content);
    after.posts[0].contentMd += '\n\n新增文字';
    expect(changed(content, after)).toEqual(['posts/travel/index.html']);
  });

  it('图片插入不改变原有图片 URL，只更新需要的新页面与邻接导航', () => {
    const after = structuredClone(content);
    after.posts[0].contentMd += '\n\n![路](/uploads/media/road.jpg)';
    const beforeImages = collectArticleImages(content.posts);
    const afterImages = collectArticleImages(after.posts);
    expect(afterImages.slice(0, 2).map(articleImageHref)).toEqual(beforeImages.map(articleImageHref));
    const paths = changed(content, after);
    expect(paths).toContain(`${articleImageHref(afterImages[2]).slice(1)}index.html`);
    expect(paths).toContain(`${articleImageHref(beforeImages[1]).slice(1)}index.html`);
    expect(paths).not.toContain(`${articleImageHref(beforeImages[0]).slice(1)}index.html`);
    expect(paths).toContain('albums/index.html');
    expect(paths).toContain('article-images/index.html');
  });

  it('封面和标题变更更新相册的实际展示，摘要不影响相册', () => {
    const cover = structuredClone(content);
    cover.posts[0].coverUrl = '/uploads/media/new-cover.jpg';
    expect(changed(content, cover)).toContain('article-images/index.html');
    expect(changed(content, cover)).toContain('albums/index.html');
    const title = structuredClone(content);
    title.posts[0].title = '新的旅行';
    expect(changed(content, title)).toContain('article-images/index.html');
    for (const image of collectArticleImages(content.posts)) {
      expect(changed(content, title)).toContain(`${articleImageHref(image).slice(1)}index.html`);
    }
    const summary = structuredClone(content);
    summary.posts[0].summary = '新的摘要';
    expect(changed(content, summary).some((path) => path.startsWith('article-images/'))).toBe(false);
  });

  it('撤回后不保留图片详情页，自定义导航页图片不进入文章相册', async () => {
    const after = structuredClone(content);
    after.posts = [];
    after.pages = [
      {
        id: 2,
        slug: 'about',
        title: '关于',
        summary: '',
        navOrder: 1,
        contentMd: '![导航图片](/uploads/media/private.jpg)',
        updatedAt: post.updatedAt,
      },
    ];
    const plans = planSite(after, options);
    expect(plans.filter((page) => page.relPath.startsWith('article-images/')).map((page) => page.relPath)).toEqual([
      'article-images/index.html',
    ]);
    const grid = await plans.find((page) => page.relPath === 'article-images/index.html')!.render();
    expect(grid.html).toContain('还没有图片');
    expect(grid.html).not.toContain('/uploads/media/private.jpg');
    const sitemap = await plans.find((page) => page.relPath === 'sitemap.xml')!.render();
    expect(sitemap.html).not.toContain('/article-images/1/');
  });
});
