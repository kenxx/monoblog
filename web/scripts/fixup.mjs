/**
 * 构建后处理：Vite MPA 会把输入 HTML 的相对路径原样带进产物，
 * 即 dist/.prerender/index.html；这里把它上移到 dist/ 根下，
 * 得到干净的 dist/index.html、dist/posts/<slug>/index.html。
 *
 * HTML 里引用的 /assets/*.css 是绝对路径，上移不影响。
 * 用法：node scripts/fixup.mjs  （npm run build 会自动调）
 */
import { existsSync, readdirSync, renameSync, rmdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const nested = join(root, 'dist', '.prerender');
const dist = join(root, 'dist');

if (!existsSync(nested)) {
  process.exit(0);
}
for (const entry of readdirSync(nested)) {
  renameSync(join(nested, entry), join(dist, entry));
}
rmdirSync(nested);
console.log('fixup: moved dist/.prerender/* -> dist/');
