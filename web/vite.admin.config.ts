import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

const __dirname = dirname(fileURLToPath(import.meta.url));

/**
 * 后台 SPA 的独立构建配置。
 * - 开发：npm run dev:admin  （HMR）
 * - 构建：npm run build:admin （产物 dist-admin/，第 2 步由 Rust 服务托管）
 *
 * 公开站走默认的 vite.config.ts（MPA 预渲染），两者互不干扰。
 */
export default defineConfig({
  plugins: [tailwindcss(), react()],
  build: {
    outDir: 'dist-admin',
    emptyOutDir: true,
    rollupOptions: {
      input: { admin: resolve(__dirname, 'admin.html') },
    },
  },
});
