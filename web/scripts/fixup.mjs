/**
 * 构建后处理：Vite MPA 会把输入 HTML 的相对路径原样带进产物，
 * 即 dist/.prerender/index.html；这里把它上移到 dist/ 根下，
 * 得到干净的 dist/index.html、dist/posts/<slug>/index.html。
 *
 * HTML 里引用的 /assets/*.css 是绝对路径，上移不影响。
 *
 * 另外：feed.xml / sitemap.xml 不是 Vite 的构建输入（collectInputs
 * 只收 .html），它们留在 .prerender/ 源目录；这里一并拷贝到 dist/。
 *
 * 用法：node scripts/fixup.mjs  （npm run build 会自动调）
 */
import { copyFileSync, existsSync, mkdirSync, readdirSync, renameSync, rmdirSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const nested = join(root, 'dist', '.prerender');
const dist = join(root, 'dist');
const prerenderDir = join(root, '.prerender');

if (existsSync(nested)) {
  for (const entry of readdirSync(nested)) {
    renameSync(join(nested, entry), join(dist, entry));
  }
  rmdirSync(nested);
  console.log('fixup: moved dist/.prerender/* -> dist/');
}

// 拷贝 Vite 未消费的非 HTML 产物（如 feed.xml / sitemap.xml）
function copyNonHtml(dir, base = dir) {
  if (!existsSync(dir)) return;
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      copyNonHtml(full, base);
    } else if (!entry.endsWith('.html')) {
      const rel = relative(base, full);
      const dest = join(dist, rel);
      mkdirSync(dirname(dest), { recursive: true });
      copyFileSync(full, dest);
      console.log(`fixup: copied ${rel} -> dist/`);
    }
  }
}
copyNonHtml(prerenderDir);
