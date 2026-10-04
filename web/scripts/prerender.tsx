/**
 * 构建时预渲染：content.json -> .prerender/**.{html,xml}
 *
 * 用法：npm run prerender   （要求先跑过 `npm run export`）
 *
 * 页面装配逻辑在 ./prerender-lib.tsx（buildSite，可被测试直接 import）；
 * 这里只负责读 content.json、写文件、汇总构建警告。
 *
 * 环境变量：
 * - BUILD_SITE_URL   站点基地址，用于 feed.xml / sitemap.xml 的绝对 URL
 *                   （默认 http://localhost:8000）
 * - PUBLIC_API_BASE  评论 API 基地址（默认 "" 即同源）
 */
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseContent } from '../src/lib/content.js';
import { buildSite } from './prerender-lib.js';

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = resolve(rootDir, '.prerender');
/** 源码 CSS 入口；Vite 构建时打包并改写为 /assets/main-[hash].css */
const CSS_HREF = '/src/main.css';

async function main(): Promise<void> {
  const contentPath = resolve(rootDir, 'src/content/content.json');
  let json: string;
  try {
    json = readFileSync(contentPath, 'utf-8');
  } catch {
    throw new Error(
      `content.json not found at ${contentPath}; run \`npm run export\` first`,
    );
  }
  const content = parseContent(json);

  console.log(
    `prerender: ${content.posts.length} posts, ${content.pages.length} pages, ` +
      `${content.albums.length} albums`,
  );

  const { pages, warnings } = await buildSite(content, {
    baseUrl: process.env.BUILD_SITE_URL || 'http://localhost:8000',
    apiBase: process.env.PUBLIC_API_BASE || '',
    cssHref: CSS_HREF,
  });

  // 全量构建：先清空旧产物，避免过期页面残留
  rmSync(outDir, { recursive: true, force: true });
  for (const p of pages) {
    const full = resolve(outDir, p.relPath);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, p.html);
    console.log(`  wrote ${p.relPath}`);
  }

  if (warnings.length > 0) {
    console.warn(`\n构建警告（${warnings.length} 条，不中断构建）：`);
    for (const w of warnings) console.warn(`  ⚠ ${w}`);
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
