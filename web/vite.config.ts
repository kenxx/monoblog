import tailwindcss from '@tailwindcss/vite';
import { readdirSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

const __dirname = dirname(fileURLToPath(import.meta.url));
const prerenderDir = resolve(__dirname, '.prerender');

/**
 * 收集预渲染好的 HTML 作为 MPA 入口。
 * .prerender/index.html               -> dist/index.html（经 scripts/fixup.mjs 上移）
 * .prerender/posts/<slug>/index.html -> dist/posts/<slug>/index.html
 *
 * 每个 HTML 里引用的 /src/main.css 会被打包成带内容哈希的产物
 * （/assets/main-[hash].css），并自动改写路径。v1 不输出客户端 JS。
 */
function collectInputs(dir: string, base: string = dir): Record<string, string> {
  const inputs: Record<string, string> = {};
  let entries: string[];
  try {
    entries = readdirSync(dir);
  } catch {
    throw new Error(
      `prerender output not found at ${prerenderDir}; run \`npm run prerender\` first`,
    );
  }
  for (const entry of entries) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      Object.assign(inputs, collectInputs(full, base));
    } else if (entry.endsWith('.html')) {
      const rel = relative(base, full); // e.g. "index.html" / "posts/hello/index.html"
      const name = rel.slice(0, -'.html'.length).split(sep).join('-'); // "index" / "posts-hello"
      inputs[name] = full;
    }
  }
  return inputs;
}

export default defineConfig({
  plugins: [tailwindcss()],
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    rollupOptions: {
      input: collectInputs(prerenderDir),
    },
  },
});
