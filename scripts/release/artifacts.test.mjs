import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { readArtifacts } from './artifacts.mjs';

test('requires both archives and rejects corrupted assets before publishing', async () => {
  const root = process.cwd();
  const dir = await mkdtemp(join(tmpdir(), 'monoblog-assets-'));
  try {
    process.chdir(dir);
    await mkdir('dist');
    const names = ['x86_64', 'aarch64'].map(arch => `monoblog-v0.2.0-${arch}-unknown-linux-gnu.tar.gz`);
    async function writeAsset(name) {
      const data = Buffer.from(name);
      const hash = createHash('sha256').update(data).digest('hex');
      await writeFile(join('dist', name), data);
      await writeFile(join('dist', name + '.sha256'), `${hash}  ${name}\n`);
    }
    await writeAsset(names[0]);
    await assert.rejects(readArtifacts('0.2.0', 'v0.2.0'), { code: 'ENOENT' });
    await writeAsset(names[1]);
    const files = await readArtifacts('0.2.0', 'v0.2.0');
    assert.equal(files.size, 5);
    const sums = await readFile('dist/SHA256SUMS', 'utf8');
    for (const name of names) assert.ok(sums.includes(name));
    await writeFile(join('dist', names[0]), 'corrupt');
    await assert.rejects(readArtifacts('0.2.0', 'v0.2.0'), /checksum mismatch/);
  } finally {
    process.chdir(root);
    await rm(dir, { recursive: true, force: true });
  }
});
