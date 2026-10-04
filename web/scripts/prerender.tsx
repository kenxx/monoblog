/**
 * 构建时预渲染：content.json -> .prerender/**.html
 *
 * 用法：npm run prerender   （要求先跑过 `npm run export`）
 *
 * 原理：用 react-dom/server 的 renderToStaticMarkup 把 React 页面组件
 * 渲染成纯 HTML 字符串，再套一层 <html> 骨架写出。v1 不输出任何
 * 客户端 JS——页面上的 <link> 指向 /src/main.css，Vite MPA 构建时会
 * 把它打包成带内容哈希的产物并改写路径。
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderToStaticMarkup } from 'react-dom/server';
import { parseContent } from '../src/lib/content.js';
import { renderMarkdown } from '../src/lib/markdown.js';
import { HomePage } from '../src/pages/HomePage.js';
import { PostPage } from '../src/pages/PostPage.js';

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = resolve(rootDir, '.prerender');
/** 源码 CSS 入口；Vite 构建时打包并改写为 /assets/main-[hash].css */
const CSS_HREF = '/src/main.css';

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function shell(opts: { title: string; description?: string; body: string }): string {
  const desc = opts.description
    ? `\n<meta name="description" content="${escapeHtml(opts.description)}">`
    : '';
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(opts.title)}</title>${desc}
<link rel="stylesheet" href="${CSS_HREF}">
</head>
<body>
${opts.body}
</body>
</html>
`;
}

function writePage(relPath: string, html: string): void {
  const full = resolve(outDir, relPath);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, html);
  console.log(`  wrote ${relPath}`);
}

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

  console.log(`prerender: ${content.posts.length} posts`);

  // 首页
  writePage(
    'index.html',
    shell({
      title: 'monoblog',
      body: renderToStaticMarkup(<HomePage posts={content.posts} />),
    }),
  );

  // 文章页
  for (const post of content.posts) {
    const bodyHtml = await renderMarkdown(post.contentMd);
    writePage(
      `posts/${post.slug}/index.html`,
      shell({
        title: `${post.title} - monoblog`,
        description: post.summary || undefined,
        body: renderToStaticMarkup(<PostPage post={post} bodyHtml={bodyHtml} />),
      }),
    );
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
