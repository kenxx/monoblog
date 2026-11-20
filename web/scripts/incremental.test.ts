import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import type { SiteContent } from '../src/lib/content.js';
import * as markdown from '../src/lib/markdown.js';
import { digest, renderIncremental, type RenderStats } from './incremental.js';
import { planSite, type BuildOptions } from './site.js';
import { articleImageHref } from '../src/lib/article-images.js';
import { collectArticleImages } from './article-images.js';

const fixture: SiteContent = {
  version: 2,
  generatedAt: '2026-10-04T00:00:00Z',
  site: { title: 'Blog', subtitle: 'Subtitle', cdnUrl: '', postsPerPage: 1, commentsDefault: false },
  posts: [
    {
      id: 1,
      slug: 'first',
      title: 'First',
      summary: 'First summary',
      contentMd: '# First body',
      publishedAt: '2026-10-02T00:00:00Z',
      updatedAt: '2026-10-03T00:00:00Z',
      commentsEnabled: false,
      category: { id: 1, slug: 'tech', name: 'Tech', description: 'Technical posts' },
      tags: [{ id: 1, slug: 'rust', name: 'Rust' }],
    },
    {
      id: 2,
      slug: 'second',
      title: 'Second',
      summary: 'Second summary',
      contentMd: '# Second body',
      publishedAt: '2026-10-01T00:00:00Z',
      updatedAt: '2026-10-01T00:00:00Z',
      commentsEnabled: false,
      category: null,
      tags: [],
    },
  ],
  pages: [
    {
      id: 1,
      slug: 'about',
      title: 'About',
      summary: '',
      contentMd: '# About body',
      navOrder: 1,
      updatedAt: '2026-10-01T00:00:00Z',
    },
  ],
  categories: [{ id: 1, slug: 'tech', name: 'Tech', description: 'Technical posts' }],
  tags: [{ id: 1, slug: 'rust', name: 'Rust' }],
  albums: [],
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

function files(root: string): string[] {
  const paths: string[] = [];
  const walk = (directory: string): void => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name);
      if (entry.isDirectory()) walk(path);
      else paths.push(relative(root, path));
    }
  };
  walk(root);
  return paths.sort();
}

describe('真实磁盘增量发布缓存', () => {
  let root: string;
  let clientDir: string;
  let cachePath: string;
  let previousDir: string | undefined;
  let generation: number;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'monoblog-incremental-'));
    clientDir = join(root, 'client');
    cachePath = join(root, '.render-cache.json');
    previousDir = undefined;
    generation = 0;
    mkdirSync(join(clientDir, 'assets'), { recursive: true });
    for (const name of ['site.css', 'comments.js', 'table.js', 'code.js']) {
      writeFileSync(join(clientDir, 'assets', name), `/* ${name} */`);
    }
  });

  afterEach(() => {
    vi.restoreAllMocks();
    rmSync(root, { recursive: true, force: true });
  });

  const publish = async (
    content = fixture,
    overrides: { rendererId?: string; previous?: string } = {},
  ): Promise<{ outDir: string; stats: RenderStats }> => {
    const outDir = join(root, `release-${++generation}`);
    const cacheOut = join(root, `.cache-next-${generation}.json`);
    const stats = await renderIncremental(content, options, {
      outDir,
      clientDir,
      cachePath,
      cacheOut,
      rendererId: overrides.rendererId ?? 'compiled-renderer-v1',
      previousDir: overrides.previous ?? previousDir,
    });
    renameSync(cacheOut, cachePath);
    previousDir = outDir;
    return { outDir, stats };
  };

  const outputCount = (content = fixture): number => planSite(content, options).length;
  const markTimes = (outDir: string): Map<string, number> => {
    const date = new Date('2020-01-02T03:04:05Z');
    const times = new Map<string, number>();
    for (const path of files(outDir)) {
      const full = join(outDir, path);
      utimesSync(full, date, date);
      times.set(path, statSync(full).mtimeMs);
    }
    return times;
  };

  it('no-op 在生成时间变化时仍零渲染，并保持全部输出 mtime 和 RSS 日期', async () => {
    const first = await publish();
    const times = markTimes(first.outDir);
    const originalFeed = readFileSync(join(first.outDir, 'feed.xml'), 'utf8');
    const later = structuredClone(fixture);
    later.generatedAt = '2026-10-05T00:00:00Z';
    const next = await publish(later);
    expect(next.stats).toEqual({
      pages: first.stats.pages,
      warnings: 0,
      rendered: 0,
      reused: outputCount(),
      removed: 0,
    });
    for (const [path, time] of times) expect(statSync(join(next.outDir, path)).mtimeMs, path).toBe(time);
    expect(readFileSync(join(next.outDir, 'feed.xml'), 'utf8')).toBe(originalFeed);
  });

  it('只改正文仅渲染一篇文章，其余 HTML/XML 和资源复用', async () => {
    const first = await publish();
    const times = markTimes(first.outDir);
    const changed = structuredClone(fixture);
    changed.posts[0].contentMd = '# Changed body';
    changed.posts[0].updatedAt = '2026-10-03T12:00:00Z';
    const next = await publish(changed);
    expect(next.stats.rendered).toBe(1);
    expect(next.stats.reused).toBe(outputCount() - 1);
    expect(readFileSync(join(next.outDir, 'posts/first/index.html'), 'utf8')).toContain('Changed body');
    for (const [path, time] of times) {
      if (path !== 'posts/first/index.html') expect(statSync(join(next.outDir, path)).mtimeMs, path).toBe(time);
    }
    expect(readFileSync(join(first.outDir, 'posts/first/index.html'), 'utf8')).not.toContain('Changed body');
  });

  it('文章图片的详情与网格复用磁盘缓存，删除和撤回会移除对应大图页面', async () => {
    const illustrated = structuredClone(fixture);
    illustrated.site.articleGalleryEnabled = true;
    illustrated.posts[0].coverUrl = '/uploads/media/cover.png';
    illustrated.posts[0].contentMd += '\n\n![正文](/uploads/media/body.png)';
    const first = await publish(illustrated);
    const times = markTimes(first.outDir);
    const images = collectArticleImages(illustrated.posts);
    const changed = structuredClone(illustrated);
    changed.posts[0].contentMd += '\n\n改动的文字';
    const next = await publish(changed);
    expect(next.stats.rendered).toBe(1);
    for (const path of [
      'article-images/index.html',
      'albums/index.html',
      ...images.map((image) => `${articleImageHref(image).slice(1)}index.html`),
    ]) {
      expect(statSync(join(next.outDir, path)).mtimeMs).toBe(times.get(path));
    }
    changed.posts[0].contentMd = '# 现在没有正文图片';
    const removed = await publish(changed);
    expect(removed.stats.removed).toBe(1);
    expect(existsSync(join(removed.outDir, `${articleImageHref(images[1]).slice(1)}index.html`))).toBe(false);
    changed.posts.shift();
    const withdrawn = await publish(changed);
    expect(existsSync(join(withdrawn.outDir, `${articleImageHref(images[0]).slice(1)}index.html`))).toBe(false);
    expect(readFileSync(join(withdrawn.outDir, 'article-images/index.html'), 'utf8')).toContain('还没有图片');
    expect(readFileSync(join(first.outDir, 'article-images/index.html'), 'utf8')).toContain('/uploads/media/cover.png');
  });

  it('文章相册关闭清理当前HTML和页面缓存，重新开启恢复图片页且无关页面继续复用', async () => {
    const illustrated = structuredClone(fixture);
    illustrated.site.articleGalleryEnabled = true;
    illustrated.posts[0].coverUrl = '/uploads/media/cover.png';
    illustrated.posts[0].contentMd += '\n\n![正文](/uploads/media/body.png)';
    const first = await publish(illustrated);
    const times = markTimes(first.outDir);
    const galleryPaths = files(first.outDir).filter((path) => path.startsWith('article-images/'));
    expect(galleryPaths).toHaveLength(3);
    const hidden = structuredClone(illustrated);
    hidden.site.articleGalleryEnabled = false;
    const disabled = await publish(hidden);
    expect(disabled.stats.removed).toBe(galleryPaths.length);
    expect(disabled.stats.rendered).toBe(2);
    expect(disabled.stats.reused).toBe(outputCount(hidden) - 2);
    expect(files(disabled.outDir).some((path) => path.startsWith('article-images/'))).toBe(false);
    const disabledCache = JSON.parse(readFileSync(cachePath, 'utf8'));
    expect(Object.keys(disabledCache.pages).some((path) => path.startsWith('article-images/'))).toBe(false);
    expect(readFileSync(join(disabled.outDir, 'albums/index.html'), 'utf8')).not.toContain('/article-images/');
    expect(readFileSync(join(disabled.outDir, 'sitemap.xml'), 'utf8')).not.toContain('/article-images/');
    expect(readFileSync(join(disabled.outDir, 'posts/first/index.html'), 'utf8')).toContain('/uploads/media/body.png');
    for (const [path, time] of times) {
      if (path.startsWith('article-images/') || ['albums/index.html', 'sitemap.xml'].includes(path)) continue;
      expect(statSync(join(disabled.outDir, path)).mtimeMs, path).toBe(time);
      expect(readFileSync(join(disabled.outDir, path)).equals(readFileSync(join(first.outDir, path))), path).toBe(true);
    }
    for (const path of galleryPaths) expect(existsSync(join(first.outDir, path)), path).toBe(true);
    const enabled = await publish(illustrated);
    expect(enabled.stats.rendered).toBe(galleryPaths.length + 2);
    expect(enabled.stats.removed).toBe(0);
    expect(files(enabled.outDir).filter((path) => path.startsWith('article-images/'))).toEqual(galleryPaths);
    const enabledCache = JSON.parse(readFileSync(cachePath, 'utf8'));
    expect(
      Object.keys(enabledCache.pages)
        .filter((path) => path.startsWith('article-images/'))
        .sort(),
    ).toEqual(galleryPaths);
    expect(readFileSync(join(enabled.outDir, 'albums/index.html'), 'utf8')).toContain('/article-images/');
    expect(readFileSync(join(enabled.outDir, 'sitemap.xml'), 'utf8')).toContain('/article-images/');
    const noop = await publish(illustrated);
    expect(noop.stats.rendered).toBe(0);
    expect(noop.stats.reused).toBe(outputCount(illustrated));
  });

  it('新增后撤回只保留当前页面；过期文章与分页从新 release 消失', async () => {
    await publish();
    const expanded = structuredClone(fixture);
    expanded.posts.push({
      ...structuredClone(fixture.posts[1]),
      id: 3,
      slug: 'third',
      title: 'Third',
      contentMd: '# Third body',
      publishedAt: '2026-10-04T00:00:00Z',
    });
    const added = await publish(expanded);
    expect(existsSync(join(added.outDir, 'posts/third/index.html'))).toBe(true);
    expect(existsSync(join(added.outDir, 'page/3/index.html'))).toBe(true);
    const withdrawn = structuredClone(fixture);
    withdrawn.posts.pop();
    const next = await publish(withdrawn);
    expect(next.stats.removed).toBe(4);
    expect(files(next.outDir).filter((path) => !path.startsWith('assets/'))).toEqual(
      planSite(withdrawn, options)
        .map((p) => p.relPath)
        .sort(),
    );
    expect(existsSync(join(next.outDir, 'posts/second/index.html'))).toBe(false);
    expect(existsSync(join(next.outDir, 'posts/third/index.html'))).toBe(false);
    expect(existsSync(join(next.outDir, 'page/2/index.html'))).toBe(false);
    expect(existsSync(join(added.outDir, 'posts/third/index.html'))).toBe(true);
  });

  it('更换 rendererId 安全全量渲染，并失效 Markdown 缓存', async () => {
    const spy = vi.spyOn(markdown, 'renderMarkdownFull');
    await publish();
    expect(spy).toHaveBeenCalledTimes(3);
    spy.mockClear();
    const next = await publish(fixture, { rendererId: 'compiled-renderer-v2' });
    expect(next.stats.rendered).toBe(outputCount());
    expect(next.stats.reused).toBe(0);
    expect(spy).toHaveBeenCalledTimes(3);
  });

  it('旧页面 checksum 不匹配时重渲染修复，其他输出仍可复用', async () => {
    const first = await publish();
    const path = 'posts/first/index.html';
    writeFileSync(join(first.outDir, path), 'corrupted html');
    const next = await publish();
    expect(next.stats.rendered).toBe(1);
    expect(next.stats.reused).toBe(outputCount() - 1);
    expect(readFileSync(join(next.outDir, path), 'utf8')).toContain('First body');
    expect(readFileSync(join(next.outDir, path), 'utf8')).not.toContain('corrupted html');
  });

  it('缓存绑定真实 active release，错误 release 的缓存回退全量渲染', async () => {
    const first = await publish();
    const other = join(root, 'other-release');
    cpSync(first.outDir, other, { recursive: true });
    const next = await publish(fixture, { previous: other });
    expect(next.stats.rendered).toBe(outputCount());
    expect(next.stats.reused).toBe(0);
    const active = join(root, 'dist');
    symlinkSync(next.outDir, active, 'dir');
    const viaSymlink = await publish(fixture, { previous: active });
    expect(viaSymlink.stats.rendered).toBe(0);
  });

  it('损坏 JSON 和页面条目安全回退，不影响旧 release', async () => {
    const first = await publish();
    const original = readFileSync(join(first.outDir, 'index.html'), 'utf8');
    writeFileSync(cachePath, '{broken cache');
    const rebuilt = await publish();
    expect(rebuilt.stats.rendered).toBe(outputCount());
    expect(readFileSync(join(first.outDir, 'index.html'), 'utf8')).toBe(original);
    const cache = JSON.parse(readFileSync(cachePath, 'utf8'));
    cache.pages['posts/first/index.html'].warnings = null;
    writeFileSync(cachePath, JSON.stringify(cache));
    const repaired = await publish();
    expect(repaired.stats.rendered).toBe(1);
    expect(repaired.stats.reused).toBe(outputCount() - 1);
  });

  it('标题变更复用 Markdown，并将缓存留在公开站点目录外', async () => {
    const spy = vi.spyOn(markdown, 'renderMarkdownFull');
    await publish();
    expect(spy).toHaveBeenCalledTimes(3);
    spy.mockClear();
    const changed = structuredClone(fixture);
    changed.posts[0].title = 'New title';
    const next = await publish(changed);
    expect(next.stats.rendered).toBeGreaterThan(0);
    expect(spy).not.toHaveBeenCalled();
    expect(readFileSync(join(next.outDir, 'posts/first/index.html'), 'utf8')).toContain('New title');
    expect(dirname(cachePath)).toBe(root);
    expect(files(next.outDir).some((path) => path.includes('cache') || path.endsWith('.json'))).toBe(false);
    const cache = JSON.parse(readFileSync(cachePath, 'utf8'));
    expect(Object.keys(cache.markdown)).toHaveLength(3);
  });

  it('损坏 Markdown payload 在需要该正文时回退实际渲染', async () => {
    const spy = vi.spyOn(markdown, 'renderMarkdownFull');
    await publish();
    const cache = JSON.parse(readFileSync(cachePath, 'utf8'));
    cache.markdown[digest(fixture.posts[0].contentMd)].data.html = '<p>tampered markdown</p>';
    writeFileSync(cachePath, JSON.stringify(cache));
    spy.mockClear();
    const changed = structuredClone(fixture);
    changed.posts[0].title = 'New title';
    const next = await publish(changed);
    expect(spy).toHaveBeenCalledExactlyOnceWith(fixture.posts[0].contentMd);
    expect(readFileSync(join(next.outDir, 'posts/first/index.html'), 'utf8')).not.toContain('tampered markdown');
  });
});
