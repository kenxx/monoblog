/** 下载固定提交的公开原始素材；只写测试目录，不接触数据库或相册。 */
import { randomUUID } from 'node:crypto';
import { cp, mkdir, readFile, rename, rm } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { directory, digest, fixtureDirectory, fixturePath, manifest, run } from './support.mjs';

async function download(base) {
  for (const file of manifest.files.filter((item) => item.url)) {
    const target = fixturePath(base, file.path);
    try {
      await readFile(target);
      if (await digest(target) !== file.sha256) throw new Error(`SHA-256 mismatch: ${file.path}; remove this test file before downloading again`);
      console.log(`verified ${file.path}`);
      continue;
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
    if (new URL(file.url).protocol !== 'https:') throw new Error('fixture downloads require HTTPS');
    await mkdir(dirname(target), { recursive: true });
    const temporary = `${target}.part-${randomUUID()}`;
    try {
      await run('curl', ['-fsSL', '--retry', '2', '--max-time', '90', '--max-filesize', '8000000',
        file.url, '-o', temporary], { timeout: 300_000 });
      if (await digest(temporary) !== file.sha256) throw new Error(`SHA-256 mismatch: ${file.path}`);
      await rename(temporary, target);
      console.log(`downloaded ${file.path}`);
    } finally {
      await rm(temporary, { force: true });
    }
  }
  await cp(resolve(directory, 'licenses'), fixturePath(base, 'licenses'), { recursive: true });
  await cp(resolve(directory, 'manifest.json'), fixturePath(base, 'manifest.json'));
  await cp(resolve(directory, 'README.md'), fixturePath(base, 'README.md'));
  console.log('Original fixtures verified. Run generate.mjs, then verify.mjs for all formats.');
}

await download(fixtureDirectory(process.argv.slice(2))).catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
