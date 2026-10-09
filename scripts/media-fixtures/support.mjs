import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { dirname, isAbsolute, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

export const directory = dirname(fileURLToPath(import.meta.url));
export const repository = resolve(directory, '../..');
export const manifest = JSON.parse(await readFile(resolve(directory, 'manifest.json'), 'utf8'));
export const run = promisify(execFile);

export function fixtureDirectory(args) {
  const at = args.indexOf('--dir');
  if (at >= 0 && (!args[at + 1] || args[at + 1].startsWith('--'))) throw new Error('--dir requires a path');
  return resolve(at >= 0 ? args[at + 1] : resolve(repository, manifest.directory));
}

/** 清单路径必须留在指定测试目录内，不接受绝对路径或目录回退。 */
export function fixturePath(base, relative) {
  const path = resolve(base, relative);
  if (isAbsolute(relative) || !path.startsWith(`${resolve(base)}${sep}`)) {
    throw new Error(`invalid fixture path: ${relative}`);
  }
  return path;
}

export async function digest(path) {
  return createHash('sha256').update(await readFile(path)).digest('hex');
}

export async function checkOriginals(base) {
  for (const file of manifest.files.filter((item) => item.url)) {
    if (await digest(fixturePath(base, file.path)) !== file.sha256) {
      throw new Error(`SHA-256 mismatch: ${file.path}`);
    }
  }
}
