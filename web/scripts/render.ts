/** Rust 通过 stdin 提供内容快照；本入口只执行已编译的页面渲染。 */
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { parseContent } from '../src/lib/content.js';
import { loadAssets } from './assets.js';
import { digest, renderIncremental, rendererIdentity } from './incremental.js';

declare const __MONOBLOG_RENDERER_DEPS__: string;

// 第三方 Markdown / Mermaid 诊断也走 stderr，stdout 专用于 Rust 的结果协议。
console.log = console.info = console.debug = (...args: unknown[]) => console.error(...args);

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      client: { type: 'string' },
      out: { type: 'string' },
      previous: { type: 'string' },
      cache: { type: 'string' },
      'cache-out': { type: 'string' },
    },
  });
  if (!values.client || !values.out)
    throw new Error('Usage: render.mjs --client <build/client> --out <empty release dir>');
  const clientDir = resolve(values.client);
  const outDir = resolve(values.out);
  const content = parseContent(readFileSync(0, 'utf8'));
  const assets = loadAssets(clientDir);
  const stats = await renderIncremental(
    content,
    {
      baseUrl: process.env.BUILD_SITE_URL || 'http://localhost:3000',
      apiBase: process.env.PUBLIC_API_BASE || '',
      assets,
    },
    {
      outDir,
      clientDir,
      rendererId: digest(`${rendererIdentity(dirname(fileURLToPath(import.meta.url)))}:${__MONOBLOG_RENDERER_DEPS__}`),
      previousDir: values.previous,
      cachePath: values.cache,
      cacheOut: values['cache-out'],
    },
  );
  // 唯一成功输出为结构化结果，发布器不需要解析自然语言日志。
  process.stdout.write(`${JSON.stringify(stats)}\n`);
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
