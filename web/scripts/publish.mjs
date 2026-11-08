// pnpm 的本地便捷入口；生产 API 直接执行同一个 Rust 发布器。
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const web = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const root = dirname(web);
const executable = process.platform === 'win32' ? 'monoblog-publish.exe' : 'monoblog-publish';
const binary =
  process.env.PUBLISH_BIN ||
  [join(root, 'target/release', executable), join(root, 'target/debug', executable)].find((path) => existsSync(path)) ||
  executable;
const child = spawn(binary, ['--web-dir', process.env.MONOBLOG_WEB_DIR || web, ...process.argv.slice(2)], {
  cwd: root,
  stdio: 'inherit',
});
child.on('error', (error) => {
  console.error(`Cannot run ${binary}: ${error.message}. Build the Rust workspace first.`);
  process.exitCode = 1;
});
child.on('exit', (code) => {
  process.exitCode = code ?? 1;
});
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => child.kill(signal));
