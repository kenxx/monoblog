import { defineConfig } from 'vitest/config';

/**
 * 独立于 vite.config.ts（MPA 构建配置要求 .prerender/ 已生成，
 * 测试不应依赖构建产物）。
 */
export default defineConfig({
  test: {
    environment: 'node',
    include: ['src/**/*.test.{ts,tsx}', 'scripts/**/*.test.{ts,tsx}'],
  },
});
