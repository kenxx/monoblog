import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

const __dirname = dirname(fileURLToPath(import.meta.url));

/**
 * 后台 SPA 的独立构建配置。
 * - 开发：pnpm dev:admin  （HMR）
 * - 构建：pnpm build:admin （产物 dist-admin/，第 2 步由 Rust 服务托管）
 *
 * 公开站走默认的 vite.config.ts（MPA 预渲染），两者互不干扰。
 */
export default defineConfig({
  base: '/admin/',
  plugins: [
    tailwindcss(),
    react(),
    {
      name: 'admin-spa-fallback',
      configureServer(server) {
        // Vite 默认回退到 index.html；后台入口是 admin.html，深链刷新需单独处理。
        server.middlewares.use((req, _res, next) => {
          const url = new URL(req.url || '/', 'http://localhost');
          if (
            (req.method === 'GET' || req.method === 'HEAD') &&
            req.headers.accept?.includes('text/html') &&
            (url.pathname === '/admin' || url.pathname.startsWith('/admin/')) &&
            !url.pathname.split('/').pop()?.includes('.')
          ) {
            req.url = `/admin/admin.html${url.search}`;
          }
          next();
        });
      },
    },
  ],
  resolve: {
    alias: [
      {
        find: './mermaid-node.js',
        replacement: resolve(__dirname, 'src/lib/mermaid-browser.ts'),
      },
    ],
  },
  server: {
    proxy: {
      '/api': { target: 'http://localhost:3000', changeOrigin: false },
      '/uploads': { target: 'http://localhost:3000', changeOrigin: false },
    },
  },
  build: {
    outDir: 'dist-admin',
    emptyOutDir: true,
    rolldownOptions: {
      input: { admin: resolve(__dirname, 'admin.html') },
      output: {
        codeSplitting: {
          // 按入口保留共享依赖的边界，登录首包不会因分块加载 AI 运行时。
          groups: [
            {
              name: 'ai-sdk',
              test: /node_modules[\\/](?:ai|zod|@ai-sdk[\\/][^\\/]+)[\\/]/,
              priority: 2,
              entriesAware: true,
            },
            { name: 'assistant-ui', test: /node_modules[\\/]@assistant-ui[\\/]/, priority: 1, entriesAware: true },
          ],
        },
      },
    },
  },
});
