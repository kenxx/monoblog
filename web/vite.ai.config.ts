import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

// 与 renderer 一样预编译；内容发布和运行时不安装依赖或构建代码。
export default defineConfig({
  publicDir: false,
  ssr: { noExternal: true },
  build: {
    ssr: fileURLToPath(new URL('./ai/worker.ts', import.meta.url)),
    outDir: 'dist-ai',
    emptyOutDir: true,
    minify: false,
    rolldownOptions: {
      output: { entryFileNames: 'worker.mjs', chunkFileNames: 'assets/[name]-[hash].mjs' },
    },
  },
});
