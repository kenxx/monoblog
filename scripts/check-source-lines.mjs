/** 检查手写源码、测试和配置；不扫描锁文件、依赖或构建产物。 */
import { readdir, readFile } from 'node:fs/promises';
import { dirname, extname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const limit = 500;
const extensions = new Set(['.rs', '.ts', '.tsx', '.js', '.mjs', '.css', '.html', '.svg', '.sql', '.sh', '.toml', '.json', '.yml', '.yaml']);
const ignored = new Set(['Cargo.lock', 'pnpm-lock.yaml', 'package-lock.json', 'yarn.lock']);
const generatedFiles = new Set(['content.json', 'web/content.json', 'web/src/content/content.json']);
const ignoredDirectories = new Set(['target', 'node_modules', 'build', 'dist', 'dist-admin', 'dist-ai', 'releases', '.git', '.pnpm-store']);
const files = [];

async function collect(directory, recursive = true) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory() && recursive && !ignoredDirectories.has(entry.name)) await collect(path);
    else if (entry.isFile() && extensions.has(extname(entry.name)) && !ignored.has(entry.name)
      && !entry.name.startsWith('.render-cache') && !generatedFiles.has(relative(root, path))) files.push(path);
  }
}

for (const directory of ['crates', 'web/src', 'web/scripts', 'web/ai', 'scripts', '.github/workflows']) {
  await collect(join(root, directory));
}
await collect(root, false);
await collect(join(root, 'web'), false);

const measured = await Promise.all(files.map(async (path) => {
  const source = await readFile(path, 'utf8');
  const lines = source ? source.split('\n').length - Number(source.endsWith('\n')) : 0;
  return { path: relative(root, path), lines };
}));
measured.sort((a, b) => b.lines - a.lines || a.path.localeCompare(b.path));
const oversized = measured.filter(({ lines }) => lines > limit);
if (oversized.length) {
  for (const { path, lines } of oversized) console.error(`${path}: ${lines} lines (limit ${limit}); split by responsibility`);
  process.exitCode = 1;
} else {
  console.log(`source lines: ${measured.length} files checked, maximum ${measured[0]?.lines ?? 0}/${limit} (${measured[0]?.path ?? 'no source files'})`);
}
