import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile, cp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve, join } from 'node:path';
import { test } from 'node:test';
import { check, sync } from './metadata.mjs';

test('release versions match and versioning changes only workspace package versions', async () => {
  await check();
  const root = process.cwd();
  const dir = await mkdtemp(join(tmpdir(), 'monoblog-version-'));
  try {
    await mkdir(join(dir, 'web'));
    for (const path of ['package.json', 'Cargo.toml', 'Cargo.lock', 'web/package.json']) {
      await cp(resolve(root, path), resolve(dir, path));
    }
    process.chdir(dir);
    const pkg = JSON.parse(await readFile('package.json', 'utf8'));
    const [major, minor, patch] = pkg.version.split('-')[0].split('.').map(Number);
    pkg.version = [major, minor, patch + 1].join('.');
    await writeFile('package.json', JSON.stringify(pkg));
    await assert.rejects(check(), /versions differ/);
    await sync();
    await check();
    const actual = JSON.parse(await readFile('web/package.json', 'utf8'));
    assert.equal(actual.version, pkg.version);
    const before = await readFile(resolve(root, 'Cargo.lock'), 'utf8');
    const after = await readFile('Cargo.lock', 'utf8');
    assert.equal(before.replace(/(\[\[package\]\]\nname = "monoblog-(?:api|core|export|publish)"\nversion = ")[^"]+/g, (_, prefix) => prefix + pkg.version), after);
  } finally {
    process.chdir(root);
    await rm(dir, { recursive: true, force: true });
  }
});
