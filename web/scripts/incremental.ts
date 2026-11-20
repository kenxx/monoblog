import { createHash } from 'node:crypto';
import {
  constants,
  copyFileSync,
  linkSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  realpathSync,
  statSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import type { SiteContent } from '../src/lib/content.js';
import { renderMarkdownFull, type RenderedMarkdown } from '../src/lib/markdown.js';
import { planSite, type BuildOptions } from './site.js';

export interface RenderStats {
  pages: number;
  warnings: number;
  /** HTML/XML 输出数；不包括资源。 */
  rendered: number;
  reused: number;
  removed: number;
}

interface CachedPage {
  inputHash: string;
  outputHash: string;
  warnings: string[];
}

interface CachedMarkdown {
  outputHash: string;
  data: RenderedMarkdown;
}

interface RenderCache {
  version: 1;
  rendererId: string;
  release: string;
  pages: Record<string, CachedPage>;
  markdown: Record<string, CachedMarkdown>;
}

export interface IncrementalOptions {
  outDir: string;
  clientDir: string;
  rendererId: string;
  previousDir?: string;
  cachePath?: string;
  cacheOut?: string;
}

export function digest(value: string | Uint8Array): string {
  return createHash('sha256').update(value).digest('hex');
}

/** 包括动态 Mermaid chunk；依赖锁指纹由 Vite 编译进入口。 */
export function rendererIdentity(serverDir: string): string {
  const hash = createHash('sha256');
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const path = resolve(dir, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (entry.isFile()) {
        hash.update(relative(serverDir, path)).update('\0').update(readFileSync(path)).update('\0');
      }
    }
  };
  walk(serverDir);
  return hash.digest('hex');
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function loadCache(path: string | undefined, previous: string | undefined): RenderCache | undefined {
  if (!path || !previous) return undefined;
  try {
    const value: unknown = JSON.parse(readFileSync(path, 'utf8'));
    if (
      !record(value) ||
      value.version !== 1 ||
      typeof value.rendererId !== 'string' ||
      value.release !== realpathSync(previous) ||
      !record(value.pages) ||
      !record(value.markdown)
    )
      return undefined;
    return value as unknown as RenderCache;
  } catch {
    // 首次部署、缓存缺失/损坏、激活与缓存在崩溃中失配，都安全回退到重新渲染。
    return undefined;
  }
}

function pageEntry(value: unknown): value is CachedPage {
  return (
    record(value) &&
    typeof value.inputHash === 'string' &&
    typeof value.outputHash === 'string' &&
    Array.isArray(value.warnings) &&
    value.warnings.every((warning) => typeof warning === 'string')
  );
}

function markdownEntry(value: unknown): value is CachedMarkdown {
  if (!record(value) || typeof value.outputHash !== 'string' || !record(value.data)) return false;
  const data = value.data;
  return (
    typeof data.html === 'string' &&
    Array.isArray(data.toc) &&
    data.toc.every(
      (item) =>
        record(item) && typeof item.level === 'number' && typeof item.id === 'string' && typeof item.text === 'string',
    ) &&
    ['hasTable', 'hasCode', 'hasMath', 'hasMermaid', 'mermaidFailed'].every((key) => typeof data[key] === 'boolean') &&
    Array.isArray(data.warnings) &&
    data.warnings.every((item) => typeof item === 'string') &&
    digest(JSON.stringify(data)) === value.outputHash
  );
}

function childPath(root: string, relPath: string): string {
  const path = resolve(root, relPath);
  const rel = relative(root, path);
  if (!rel || rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel))
    throw new Error(`Invalid output path: ${relPath}`);
  return path;
}

function matches(path: string | undefined, hash: string): path is string {
  if (!path) return false;
  try {
    return statSync(path).isFile() && digest(readFileSync(path)) === hash;
  } catch {
    return false;
  }
}

/** Release 内的文件不再修改；硬链接复用保留内容与 mtime，S3 sync 也能跳过它们。 */
function reuseFile(source: string, destination: string): void {
  mkdirSync(dirname(destination), { recursive: true });
  try {
    linkSync(source, destination);
  } catch {
    copyFileSync(source, destination, constants.COPYFILE_FICLONE);
    const metadata = statSync(source);
    utimesSync(destination, metadata.atimeMs / 1000, metadata.mtimeMs / 1000);
  }
}

function copyAssets(source: string, destination: string, previous: string | undefined): void {
  mkdirSync(destination, { recursive: true });
  for (const entry of readdirSync(source, { withFileTypes: true })) {
    const input = resolve(source, entry.name);
    const output = resolve(destination, entry.name);
    const old = previous ? resolve(previous, entry.name) : undefined;
    if (entry.isDirectory()) copyAssets(input, output, old);
    else if (entry.isFile()) {
      if (matches(old, digest(readFileSync(input)))) reuseFile(old, output);
      else {
        copyFileSync(input, output, constants.COPYFILE_FICLONE);
        const metadata = statSync(input);
        utimesSync(output, metadata.atimeMs / 1000, metadata.mtimeMs / 1000);
      }
    } else throw new Error(`Unsupported built asset: ${input}`);
  }
}

export async function renderIncremental(
  content: SiteContent,
  options: BuildOptions,
  paths: IncrementalOptions,
): Promise<RenderStats> {
  const outDir = resolve(paths.outDir);
  const previous = paths.previousDir ? resolve(paths.previousDir) : undefined;
  const cached = loadCache(paths.cachePath, previous);
  const compatible = cached?.rendererId === paths.rendererId;
  const next: RenderCache = { version: 1, rendererId: paths.rendererId, release: outDir, pages: {}, markdown: {} };
  const activeMarkdown = new Set([...content.posts, ...content.pages].map((item) => digest(item.contentMd)));
  if (compatible) {
    for (const key of activeMarkdown) {
      const entry = cached.markdown[key];
      if (markdownEntry(entry)) next.markdown[key] = entry;
    }
  }
  const markdown = async (source: string): Promise<RenderedMarkdown> => {
    const key = digest(source);
    if (next.markdown[key]) return next.markdown[key].data;
    const data = await renderMarkdownFull(source);
    next.markdown[key] = { data, outputHash: digest(JSON.stringify(data)) };
    return data;
  };
  const plans = planSite(content, options, markdown);
  mkdirSync(outDir, { recursive: true });
  if (readdirSync(outDir).length) throw new Error('Release directory must be empty');
  // 部署路径可经过符号链接；缓存和 previous 必须绑定同一个真实 release。
  next.release = realpathSync(outDir);
  const stats: RenderStats = {
    pages: plans.filter((plan) => plan.relPath.endsWith('.html')).length,
    warnings: 0,
    rendered: 0,
    reused: 0,
    removed: 0,
  };
  for (const plan of plans) {
    const inputHash = digest(JSON.stringify(plan.input));
    const entry = cached?.pages[plan.relPath];
    const old = previous ? childPath(previous, plan.relPath) : undefined;
    const destination = childPath(outDir, plan.relPath);
    if (compatible && pageEntry(entry) && entry.inputHash === inputHash && matches(old, entry.outputHash)) {
      reuseFile(old, destination);
      next.pages[plan.relPath] = entry;
      ++stats.reused;
    } else {
      const rendered = await plan.render();
      const outputHash = digest(rendered.html);
      if (matches(old, outputHash)) reuseFile(old, destination);
      else {
        mkdirSync(dirname(destination), { recursive: true });
        writeFileSync(destination, rendered.html);
      }
      next.pages[plan.relPath] = { inputHash, outputHash, warnings: rendered.warnings };
      ++stats.rendered;
    }
    const warnings = next.pages[plan.relPath].warnings;
    stats.warnings += warnings.length;
    for (const warning of warnings) console.error(`warning: ${warning}`);
  }
  if (cached) stats.removed = Object.keys(cached.pages).filter((path) => !Object.hasOwn(next.pages, path)).length;
  copyAssets(
    resolve(paths.clientDir, 'assets'),
    resolve(outDir, 'assets'),
    previous ? resolve(previous, 'assets') : undefined,
  );
  if (paths.cacheOut) writeFileSync(paths.cacheOut, JSON.stringify(next));
  return stats;
}
