import tailwindcss from '@tailwindcss/vite';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

// 资源只随代码部署编译。内容发布时从 manifest 读取这些固定入口的哈希路径。
export default defineConfig({
  plugins: [tailwindcss()],
  publicDir: false,
  build: {
    outDir: 'build/client',
    emptyOutDir: true,
    manifest: true,
    rolldownOptions: {
      input: {
        styles: fileURLToPath(new URL('./src/reader-entry.css', import.meta.url)),
        'math-style': fileURLToPath(new URL('./src/math.css', import.meta.url)),
        'gallery-style': fileURLToPath(new URL('./src/gallery-entry.css', import.meta.url)),
        comments: fileURLToPath(new URL('./src/comments.ts', import.meta.url)),
        'table-sort': fileURLToPath(new URL('./src/enhancements/table-sort.ts', import.meta.url)),
        'gallery-viewer': fileURLToPath(new URL('./src/enhancements/gallery-viewer.ts', import.meta.url)),
        'code-tools': fileURLToPath(new URL('./src/enhancements/code-tools.ts', import.meta.url)),
      },
    },
  },
});
