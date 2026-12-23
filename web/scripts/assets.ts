import { readFileSync, statSync } from 'node:fs';
import { resolve, sep } from 'node:path';

export interface SiteAssets {
  styles: string[];
  mathStyle?: string;
  galleryStyle?: string;
  tableSort: string;
  galleryViewer: string;
  codeTools: string;
  comments: string;
}

interface ManifestEntry {
  file: string;
  imports?: string[];
  css?: string[];
}

/** 只接受构建目录内存在的资源，缺失/损坏的部署包必须在激活前失败。 */
export function loadAssets(clientDir: string): SiteAssets {
  const root = resolve(clientDir);
  const manifest = JSON.parse(readFileSync(resolve(root, '.vite/manifest.json'), 'utf8')) as Record<
    string,
    ManifestEntry
  >;
  const url = (file: string): string => {
    if (
      typeof file !== 'string' ||
      !/^assets\/[\w./-]+$/.test(file) ||
      file.split('/').some((part) => !part || part === '.' || part === '..') ||
      !resolve(root, file).startsWith(`${root}${sep}`) ||
      !statSync(resolve(root, file)).isFile()
    ) {
      throw new Error(`Invalid or missing built asset: ${file}`);
    }
    return `/${file}`;
  };
  const entry = (key: string): ManifestEntry => {
    const value = manifest[key];
    if (!value || typeof value.file !== 'string') throw new Error(`Missing manifest entry: ${key}`);
    return value;
  };
  const styles = new Set([url(entry('src/reader-entry.css').file)]);
  const visited = new Set<string>();
  const script = (key: string): string => {
    const value = entry(key);
    if (!visited.has(key)) {
      visited.add(key);
      for (const css of value.css ?? []) styles.add(url(css));
      for (const imported of value.imports ?? []) script(imported);
    }
    return url(value.file);
  };
  const comments = script('src/comments.ts');
  const tableSort = script('src/enhancements/table-sort.ts');
  const codeTools = script('src/enhancements/code-tools.ts');
  const galleryViewer = script('src/enhancements/gallery-viewer.ts');
  return {
    styles: [...styles],
    mathStyle: url(entry('src/math.css').file),
    galleryStyle: url(entry('src/gallery-entry.css').file),
    tableSort,
    codeTools,
    comments,
    galleryViewer,
  };
}
