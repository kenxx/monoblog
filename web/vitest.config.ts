import { defineConfig } from 'vitest/config';

/**
 * 独立于资源构建配置，测试不读取部署产物或数据库。
 */
export default defineConfig({
  test: {
    environment: 'node',
    include: ['src/**/*.test.{ts,tsx}', 'scripts/**/*.test.{ts,tsx}', 'ai/**/*.test.ts'],
  },
});
