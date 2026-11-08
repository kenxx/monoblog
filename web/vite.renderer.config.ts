import react from '@vitejs/plugin-react';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

// 这是可在部署后重复执行的 Node 渲染器，不读取数据库或内容文件。
export default defineConfig({
  plugins: [react()],
  define: {
    __MONOBLOG_RENDERER_DEPS__: JSON.stringify(
      createHash('sha256')
        .update(readFileSync(new URL('./pnpm-lock.yaml', import.meta.url)))
        .digest('hex'),
    ),
  },
  publicDir: false,
  build: {
    ssr: fileURLToPath(new URL('./scripts/render.ts', import.meta.url)),
    outDir: 'build/server',
    emptyOutDir: true,
    minify: false,
    rolldownOptions: {
      output: { entryFileNames: 'render.mjs', chunkFileNames: 'assets/[name]-[hash].mjs' },
    },
  },
});
