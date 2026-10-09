/** 真实媒体测试的临时数据库、部署目录与 HTTP 服务生命周期。 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { access, cp, lstat, mkdir, mkdtemp, readFile, readdir, readlink, rm, stat, symlink } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

export const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

export async function fingerprint(directory) {
  const files = {};
  async function walk(relative = '') {
    for (const entry of (await readdir(join(directory, relative), { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))) {
      const path = join(relative, entry.name);
      if (entry.isDirectory()) await walk(path);
      else {
        const metadata = await stat(join(directory, path));
        files[path] = { sha256: sha256(await readFile(join(directory, path))), mtimeMs: metadata.mtimeMs, size: metadata.size };
      }
    }
  }
  await walk();
  return files;
}

export async function existingSite(directory) {
  try {
    const metadata = await lstat(directory);
    return { target: metadata.isSymbolicLink() ? await readlink(directory) : null, files: await fingerprint(directory) };
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

export async function existingFile(path) {
  try {
    const metadata = await stat(path);
    return { sha256: sha256(await readFile(path)), mtimeMs: metadata.mtimeMs, mode: metadata.mode & 0o777 };
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

async function unusedPort() {
  const listener = createServer();
  await new Promise((done, fail) => listener.once('error', fail).listen(0, '127.0.0.1', done));
  const port = listener.address().port;
  await new Promise((done) => listener.close(done));
  return port;
}

export async function createMediaEnvironment(root, signal) {
  assert.notEqual(process.platform, 'win32', 'media smoke verifies Unix native publication');
  const directory = await mkdtemp(join(tmpdir(), 'monoblog media test '));
  const deployment = join(directory, 'web');
  const database = join(directory, 'media.db');
  const password = `media-test-${randomBytes(18).toString('hex')}`;
  let server, output = '', spawnError, cookie = '', cleaned = false;
  async function cleanup() {
    if (cleaned) return;
    cleaned = true;
    if (server && server.exitCode === null && server.signalCode === null && server.pid) {
      const exited = new Promise((done) => server.once('close', done));
      server.kill('SIGTERM');
      await Promise.race([exited, delay(5000)]);
      if (server.exitCode === null && server.signalCode === null) {
        server.kill('SIGKILL');
        await exited;
      }
    }
    await rm(directory, { recursive: true, force: true });
  }
  try {
    const web = join(root, 'web');
    await Promise.all([access(join(root, 'target/debug/monoblog-api')), access(join(root, 'target/debug/monoblog-publish')),
      access(join(web, 'build/server/render.mjs')), access(join(web, 'dist-admin/admin.html'))]);
    await mkdir(deployment);
    await cp(join(web, 'build'), join(deployment, 'build'), { recursive: true, preserveTimestamps: true });
    await cp(join(web, 'dist-admin'), join(deployment, 'dist-admin'), { recursive: true });
    await symlink(join(web, 'node_modules'), join(deployment, 'node_modules'), 'dir');
    const origin = `http://127.0.0.1:${await unusedPort()}`;
    const env = {
      ...process.env, DATABASE_URL: `sqlite:${database}`, MONOBLOG_DB: database, MONOBLOG_WEB_DIR: deployment,
      NODE_BIN: process.execPath, PUBLISH_BIN: join(root, 'target/debug/monoblog-publish'),
      ADMIN_PASSWORD: password, PORT: new URL(origin).port, COOKIE_SECURE: 'false', TRUSTED_PROXY_IPS: '',
      BUILD_SITE_URL: origin, PUBLIC_API_BASE: '', SYNC_CMD: '', PURGE_CMD: '',
      S3_BUCKET: '', S3_ACCESS_KEY: '', S3_SECRET_KEY: '', S3_ENDPOINT: '', S3_PUBLIC_BASE: '',
    };
    delete env.PUBLISH_SCRIPT;
    async function http(path, { method = 'GET', body, headers = {}, status = 200, authenticated = true, timeout = 180000 } = {}) {
      const response = await fetch(`${origin}${path}`, {
        method, headers: { ...(authenticated ? { Origin: origin, Cookie: cookie } : {}), ...headers }, body,
        signal: AbortSignal.any([signal, AbortSignal.timeout(timeout)]),
      });
      if (response.status !== status) {
        throw new Error(`${method} ${path}: expected ${status}, got ${response.status}: ${await response.text()}`);
      }
      const session = response.headers.get('set-cookie');
      if (session) cookie = session.split(';')[0];
      return response;
    }
    async function api(path, { method = 'GET', body, status = 200 } = {}) {
      const response = await http(`/api/${path}`, { method, status,
        ...(body !== undefined ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}),
      });
      return JSON.parse(await response.text());
    }
    server = spawn(join(root, 'target/debug/monoblog-api'), [], { cwd: directory, env });
    const capture = (chunk) => { output = (output + chunk).slice(-16000); };
    server.stdout.on('data', capture);
    server.stderr.on('data', capture);
    server.once('error', (error) => { spawnError = error; });
    const deadline = Date.now() + 15000;
    while (true) {
      signal.throwIfAborted();
      if (spawnError) throw spawnError;
      if (server.exitCode !== null || server.signalCode !== null) throw new Error(`API exited: ${output}`);
      try { await api('admin/albums', { status: 401 }); break; }
      catch (error) { if (Date.now() >= deadline) throw error; await delay(100); }
    }
    await api('admin/login', { method: 'POST', body: { password } });
    assert.equal((await api('admin/storage')).enabled, false, 'temporary database must use local storage');
    return { directory, deployment, database, origin, password, http, api, cleanup, log: () => output };
  } catch (error) {
    console.error(output);
    await cleanup();
    throw error;
  }
}
