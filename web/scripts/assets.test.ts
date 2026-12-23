import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { loadAssets } from './assets.js';

const temporary: string[] = [];
afterEach(() => {
  for (const dir of temporary.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function fixture() {
  const dir = mkdtempSync(join(tmpdir(), 'monoblog-assets-'));
  temporary.push(dir);
  mkdirSync(join(dir, 'assets'));
  mkdirSync(join(dir, '.vite'));
  const manifest: Record<string, { file: string; imports?: string[]; css?: string[] }> = {
    'src/reader-entry.css': { file: 'assets/styles-fixed.css' },
    'src/math.css': { file: 'assets/math-fixed.css' },
    'src/gallery-entry.css': { file: 'assets/gallery-style-fixed.css' },
    'src/comments.ts': { file: 'assets/comments-fixed.js', imports: ['_shared.js'] },
    'src/enhancements/table-sort.ts': { file: 'assets/table-sort-fixed.js' },
    'src/enhancements/gallery-viewer.ts': { file: 'assets/gallery-viewer-fixed.js' },
    'src/enhancements/code-tools.ts': { file: 'assets/code-tools-fixed.js' },
    '_shared.js': { file: 'assets/shared-fixed.js', css: ['assets/shared-fixed.css'] },
  };
  for (const entry of Object.values(manifest)) {
    for (const file of [entry.file, ...(entry.css ?? [])]) writeFileSync(join(dir, file), 'built');
  }
  const save = () => writeFileSync(join(dir, '.vite/manifest.json'), JSON.stringify(manifest));
  save();
  return { dir, manifest, save };
}

describe('部署资源 manifest', () => {
  it('读取哈希 URL，并包含共享 chunk 的样式', () => {
    const { dir } = fixture();
    expect(loadAssets(dir)).toEqual({
      styles: ['/assets/styles-fixed.css', '/assets/shared-fixed.css'],
      mathStyle: '/assets/math-fixed.css',
      galleryStyle: '/assets/gallery-style-fixed.css',
      comments: '/assets/comments-fixed.js',
      tableSort: '/assets/table-sort-fixed.js',
      codeTools: '/assets/code-tools-fixed.js',
      galleryViewer: '/assets/gallery-viewer-fixed.js',
    });
  });

  it('缺少入口或资源文件时拒绝发布', () => {
    const { dir, manifest, save } = fixture();
    delete manifest['src/comments.ts'];
    save();
    expect(() => loadAssets(dir)).toThrow('Missing manifest entry: src/comments.ts');
    const other = fixture();
    rmSync(join(other.dir, 'assets/styles-fixed.css'));
    expect(() => loadAssets(other.dir)).toThrow();
  });

  it('拒绝逃逸路径，避免生成无法部署的资源 URL', () => {
    const { dir, manifest, save } = fixture();
    manifest['src/reader-entry.css'].file = 'assets/../.vite/manifest.json';
    save();
    expect(() => loadAssets(dir)).toThrow('Invalid or missing built asset');
  });
});
