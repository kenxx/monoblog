/** 临时数据库与部署目录上的集成验证；代码只编译一次，内容发布不调用编译工具。 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cp, lstat, mkdir, mkdtemp, readFile, readdir, readlink, realpath, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { validateAuthoring } from './smoke/authoring.mjs';
import { validateAi } from './smoke/ai.mjs';
import { assertMarkdownPublication, integrationArticle } from './smoke/markdown.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const web = join(root, 'web');
const skipCodeBuild = process.argv.includes('--skip-code-build');
const browserCheck = process.argv.includes('--browser');
assert.ok(process.argv.slice(2).every((arg) => ['--skip-code-build', '--browser'].includes(arg)), 'unknown smoke-test argument');
const temporary = await mkdtemp(join(tmpdir(), 'monoblog publish test '));
const deployment = join(temporary, 'web deployment');
const db = join(temporary, 'test database.db');
const dist = join(deployment, 'dist');
const cache = join(deployment, '.render-cache.json');
const binaries = resolve(root, process.env.CARGO_TARGET_DIR || 'target', 'debug');
const publisher = join(binaries, 'monoblog-publish');
const forbiddenLog = join(temporary, 'forbidden-tools.log');
let server;
let output = '';
let spawnError;
let cookie = '';
let origin;
let env;

async function run(command, args, { cwd = root, environment = env, expectSuccess = true } = {}) {
  const child = spawn(command, args, { cwd, env: environment, signal: AbortSignal.timeout(120000) });
  let log = '';
  const collect = (chunk) => { log = (log + chunk).slice(-20000); };
  child.stdout.on('data', collect);
  child.stderr.on('data', collect);
  const code = await new Promise((ok, fail) => {
    child.once('error', fail);
    child.once('close', ok);
  });
  assert.equal(typeof code, 'number', `${command} terminated without an exit code:\n${log}`);
  if (expectSuccess) assert.equal(code, 0, `${command} failed:\n${log}`);
  else assert.notEqual(code, 0, `${command} unexpectedly succeeded:\n${log}`);
  return log;
}

async function fingerprint(directory) {
  const files = {};
  async function walk(relative = '') {
    const entries = await readdir(join(directory, relative), { withFileTypes: true });
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      const path = join(relative, entry.name);
      if (entry.isDirectory()) await walk(path);
      else {
        const content = await readFile(join(directory, path));
        const metadata = await stat(join(directory, path));
        files[path] = { sha256: createHash('sha256').update(content).digest('hex'), mtimeMs: metadata.mtimeMs, size: metadata.size };
      }
    }
  }
  await walk();
  return files;
}

async function existingCache(path) {
  try {
    const metadata = await stat(path);
    const content = await readFile(path);
    return { sha256: createHash('sha256').update(content).digest('hex'), mtimeMs: metadata.mtimeMs, size: metadata.size, mode: metadata.mode & 0o777 };
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

async function existingSite(directory) {
  try {
    const metadata = await lstat(directory);
    return { target: metadata.isSymbolicLink() ? await readlink(directory) : null, files: await fingerprint(directory) };
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

async function activeRelease() {
  assert.ok((await lstat(dist)).isSymbolicLink(), 'Unix publication must activate dist via a symlink');
  const target = await readlink(dist);
  assert.ok(!target.startsWith('/') && target.startsWith('releases/release-'), `unexpected release target: ${target}`);
  return target;
}

async function api(path, { method = 'GET', body, status = 200, revision } = {}) {
  const response = await fetch(`${origin}/api/${path}`, {
    method,
    headers: { Origin: origin, Cookie: cookie, ...(body ? { 'Content-Type': 'application/json' } : {}), ...(revision == null ? {} : { 'If-Match': `"${revision}"` }) },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(120000),
  });
  const text = await response.text();
  assert.equal(response.status, status, `${method} ${path}: ${text}`);
  if (response.headers.get('set-cookie')) cookie = response.headers.get('set-cookie').split(';')[0];
  return JSON.parse(text);
}

async function publicText(path, status = 200) {
  const response = await fetch(`${origin}${path}`, { signal: AbortSignal.timeout(10000) });
  const text = await response.text();
  assert.equal(response.status, status, `public ${path}: ${text}`);
  return { response, text };
}

try {
  assert.notEqual(process.platform, 'win32', 'this smoke test verifies Unix symlink publication');
  const originalSite = await existingSite(join(web, 'dist'));
  const originalCache = await existingCache(join(web, '.render-cache.json'));
  if (!skipCodeBuild) {
    const missingDb = join(temporary, 'code compilation must not open this.db');
    await run('pnpm', ['build'], { cwd: web, environment: {
      ...process.env, MONOBLOG_DB: missingDb, DATABASE_URL: `sqlite:${missingDb}`,
      BUILD_SITE_URL: 'not-a-runtime-site-url', PUBLIC_API_BASE: 'not-a-runtime-api-origin',
    } });
    await assert.rejects(stat(missingDb), { code: 'ENOENT' });
  }
  const codeArtifacts = await fingerprint(join(web, 'build'));
  assert.ok(codeArtifacts['server/render.mjs'], 'pnpm build must produce build/server/render.mjs');
  assert.ok(Object.keys(codeArtifacts).some((path) => path.startsWith('client/assets/')), 'pnpm build must produce client assets');
  assert.deepEqual(await existingSite(join(web, 'dist')), originalSite, 'code compilation must not publish content');
  assert.deepEqual(await existingCache(join(web, '.render-cache.json')), originalCache, 'code compilation must not modify content cache');

  await mkdir(deployment, { recursive: true });
  await cp(join(web, 'build'), join(deployment, 'build'), { recursive: true, preserveTimestamps: true });
  await cp(join(web, 'dist-admin'), join(deployment, 'dist-admin'), { recursive: true });
  await cp(join(web, 'dist-ai'), join(deployment, 'dist-ai'), { recursive: true });
  await symlink(join(web, 'node_modules'), join(deployment, 'node_modules'), 'dir');
  const deployedArtifacts = await fingerprint(join(deployment, 'build'));
  const runtimeBin = join(temporary, 'runtime-bin');
  await mkdir(runtimeBin);
  for (const command of ['pnpm', 'npm', 'npx', 'vite', 'cargo', 'corepack', 'aws']) {
    // 使用环境变量传递日志路径，避免把含空格的临时路径嵌入 shell 代码。
    await writeFile(join(runtimeBin, command), '#!/bin/sh\nprintf "%s\\n" "$0" >> "$MONOBLOG_FORBIDDEN_TOOLS_LOG"\nexit 99\n', { mode: 0o755 });
  }
  const listener = createServer();
  await new Promise((ok, fail) => listener.once('error', fail).listen(0, '127.0.0.1', ok));
  const port = listener.address().port;
  await new Promise((ok) => listener.close(ok));
  origin = `http://127.0.0.1:${port}`;
  env = {
    ...process.env,
    PATH: `${runtimeBin}:/usr/bin:/bin`,
    DATABASE_URL: `sqlite:${db}`, MONOBLOG_DB: db, MONOBLOG_WEB_DIR: deployment,
    NODE_BIN: process.execPath, PUBLISH_BIN: publisher,
    MONOBLOG_FORBIDDEN_TOOLS_LOG: forbiddenLog,
    ADMIN_PASSWORD: 'monoblog-smoke-test-password', PORT: String(port),
    COOKIE_SECURE: 'false', TRUSTED_PROXY_IPS: '', BUILD_SITE_URL: origin, PUBLIC_API_BASE: '',
    S3_BUCKET: '', S3_ACCESS_KEY: '', S3_SECRET_KEY: '', S3_ENDPOINT: '', S3_PUBLIC_BASE: '',
    SYNC_CMD: '', PURGE_CMD: '',
  };
  delete env.PUBLISH_SCRIPT;
  delete env.MONOBLOG_AI_WORKER;

  async function unchangedCode() {
    assert.deepEqual(await fingerprint(join(web, 'build')), codeArtifacts, 'publication rewrote project code artifacts');
    assert.deepEqual(await fingerprint(join(deployment, 'build')), deployedArtifacts, 'publication rewrote deployed code artifacts');
    await assert.rejects(stat(forbiddenLog), { code: 'ENOENT' });
  }
  function incrementalStats(result) {
    for (const field of ['pages', 'warnings', 'rendered', 'reused', 'removed']) {
      assert.ok(Number.isSafeInteger(result[field]) && result[field] >= 0, `missing or invalid ${field}: ${JSON.stringify(result)}`);
    }
    assert.ok(result.pages > 0);
    assert.equal(result.warnings, 0);
    assert.equal(result.rendered + result.reused, result.pages + 2, 'incremental counts include HTML plus feed.xml/sitemap.xml');
    return { pages: result.pages, rendered: result.rendered, reused: result.reused, removed: result.removed };
  }
  async function committedCache(release, stats) {
    assert.equal((await stat(cache)).mode & 0o777, 0o600, 'render cache contains private content and must be readable only by the service account');
    const saved = JSON.parse(await readFile(cache, 'utf8'));
    assert.equal(saved.release, await realpath(join(deployment, release)), 'cache must refer to the successfully activated release');
    assert.equal(Object.keys(saved.pages).length, stats.pages + 2);
    await assert.rejects(stat(join(dist, '.render-cache.json')), { code: 'ENOENT' });
  }
  async function publishFromCli(extra = {}) {
    const log = await run(publisher, ['--db', db, '--web-dir', deployment], { environment: { ...env, ...extra } });
    const result = {};
    for (const field of ['pages', 'warnings', 'rendered', 'reused', 'removed']) {
      const metric = log.match(new RegExp(`^${field.toUpperCase()}=(\\d+)$`, 'm'));
      assert.ok(metric, `missing CLI ${field}: ${log}`);
      result[field] = Number(metric[1]);
    }
    const stats = incrementalStats(result);
    await unchangedCode();
    const release = await activeRelease();
    await committedCache(release, stats);
    return { release, stats };
  }
  async function publishFromApi() {
    const result = await api('admin/build', { method: 'POST' });
    assert.equal(result.ok, true, JSON.stringify(result));
    const stats = incrementalStats(result);
    await unchangedCode();
    const release = await activeRelease();
    await committedCache(release, stats);
    return { release, stats };
  }

  server = spawn(join(binaries, 'monoblog-api'), [], { cwd: root, env });
  const capture = (chunk) => { output = (output + chunk).slice(-16000); };
  server.stdout.on('data', capture);
  server.stderr.on('data', capture);
  server.once('error', (error) => { spawnError = error; });
  const deadline = Date.now() + 15000;
  while (true) {
    if (spawnError) throw spawnError;
    if (server.exitCode !== null) throw new Error(`API exited: ${output}`);
    try {
      await api('admin/posts', { status: 401 });
      break;
    } catch (error) {
      if (Date.now() >= deadline) throw error;
      await delay(100);
    }
  }
  assert.deepEqual(JSON.parse((await publicText('/healthz')).text), { ok: true });
  assert.deepEqual(JSON.parse((await publicText('/readyz')).text), { ok: true });
  const unpublished = await publicText('/', 503);
  assert.match(unpublished.text, /\/admin\//, 'first-run homepage should link to the admin');
  await api('admin/login', { method: 'POST', body: { password: env.ADMIN_PASSWORD } });
  await validateAuthoring(api, { origin, password: env.ADMIN_PASSWORD });
  await validateAi(api, origin, cookie);
  assert.equal((await api('admin/storage')).enabled, false);
  const local = await api('admin/media/sign', { method: 'POST', body: { filename: 'local.png', content_type: 'image/png', kind: 'image' } });
  assert.ok(local.upload_url.startsWith('/api/admin/media/local/'));
  const image = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j2ioAAAAASUVORK5CYII=', 'base64');
  const uploaded = await fetch(`${origin}${local.upload_url}`, { method: 'PUT', headers: { Origin: origin, Cookie: cookie, 'Content-Type': 'image/png' }, body: image });
  assert.equal(uploaded.status, 204);
  const localFile = await fetch(`${origin}${local.public_url}`);
  assert.equal(localFile.status, 200);
  assert.deepEqual(Buffer.from(await localFile.arrayBuffer()), image);
  await api('admin/media/complete', { method: 'POST', body: { key: local.key, url: local.public_url, kind: 'image', size: image.length }, status: 201 });
  assert.deepEqual(await readFile(join(temporary, 'data/uploads', local.key)), image);
  const storage = { enabled: true, bucket: 'smoke-bucket', region: 'us-east-1', endpoint: 'https://objects.example.invalid', public_base: 'https://cdn.example.invalid', sync_site: false };
  const savedStorage = await api('admin/storage', { method: 'PUT', body: { ...storage, access_key: 'smoke-access-key', secret_key: 'smoke-private-secret' } });
  assert.equal(savedStorage.secret_key_set, true);
  assert.ok(!JSON.stringify(await api('admin/storage')).includes('smoke-private-secret'));
  const remote = await api('admin/media/sign', { method: 'POST', body: { filename: 'remote.png', content_type: 'image/png' } });
  assert.ok(remote.upload_url.startsWith('https://objects.example.invalid/smoke-bucket/'));
  await api('admin/storage', { method: 'PUT', body: { ...storage, enabled: false } });
  assert.equal((await fetch(`${origin}${local.public_url}`)).status, 200, 'switching storage must preserve local URLs');
  await api('admin/settings', { method: 'PUT', body: {
    site_title: 'Smoke & Blog', site_subtitle: '端到端测试', posts_per_page: '1', comments_default: '1',
  } });
  const category = await api('admin/categories', { method: 'POST', body: { name: 'Technical' }, status: 201 });
  const tag = await api('admin/tags', { method: 'POST', body: { name: 'Rust' }, status: 201 });
  const integration = integrationArticle(category, tag, local.public_url);
  const post = await api('admin/posts', {
    method: 'POST', body: integration, status: 201,
  });
  for (const field of ['title', 'slug', 'summary', 'content_md', 'cover_url', 'category_id']) {
    assert.equal(post[field], integration[field], `saved ${field} must match the metadata fixture`);
  }
  assert.deepEqual(post.tags.map(({ id }) => id), integration.tags);
  await api(`admin/posts/${post.id}/publish`, { method: 'POST', revision: post.revision });
  assert.equal(post.cover_url, local.public_url);
  const withdrawn = await api('admin/posts', { method: 'POST', body: { title: 'Second', slug: 'second', content_md: '普通文章', cover_url: 'https://example.com/second-cover.png', status: 'published' }, status: 201 });
  await api('admin/posts', { method: 'POST', body: { title: 'Private draft', slug: 'private-draft',
    cover_url: '/uploads/media/private-cover.png', content_md: '![草稿图片](/uploads/media/private-body.png)' }, status: 201 });
  await api('admin/posts', { method: 'POST', body: { title: 'About', slug: 'about', content_md: '导航页', is_page: true, status: 'published' }, status: 201 });
  const { pages } = await api('admin/pages');
  assert.equal(pages[0].slug, 'about');
  const album = await api('admin/albums', { method: 'POST', body: { name: 'Trip', slug: 'trip' }, status: 201 });
  const photo = await api(`admin/albums/${album.id}/photos`, { method: 'POST', body: {
    s3_key: 'album/trip/test.jpg', url: 'https://example.com/test.jpg', caption: '测试照片',
  }, status: 201 });
  await api(`admin/albums/${album.id}/cover`, { method: 'POST', body: { photo_id: photo.id } });
  assert.ok((await api('admin/media/sign', { method: 'POST', body: { kind: 'image', filename: 'test.png', content_type: 'image/png' } })).public_url.startsWith('/uploads/'));
  await api('public/posts/integration/comments', { method: 'POST', body: { author_name: '访客', content: '测试评论' }, status: 201 });
  const { comments } = await api('admin/comments?status=pending');
  await api(`admin/comments/${comments[0].id}/approve`, { method: 'POST' });
  const approved = await api('public/posts/integration/comments');
  assert.equal(approved.comments.length, 1);
  const preflight = await fetch(`${origin}/api/public/posts/integration/comments`, { method: 'OPTIONS', headers: {
    Origin: 'https://blog.example.com', 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'content-type',
  } });
  assert.equal(preflight.status, 200);
  assert.equal(preflight.headers.get('access-control-allow-origin'), '*');
  const crossSite = await fetch(`${origin}/api/admin/build`, { method: 'POST', headers: { Origin: 'https://other.example.com', Cookie: cookie } });
  assert.equal(crossSite.status, 403);

  // 独立 CLI 首次发布：文章相册默认隐藏，包含图片的文章仍正常发布。
  assert.equal((await api('admin/settings')).settings.article_gallery_enabled, '0');
  const defaultGallery = await api('admin/article-gallery');
  assert.equal(defaultGallery.name, '文章相册');
  assert.equal(defaultGallery.enabled, false);
  assert.ok(defaultGallery.description && defaultGallery.posts.some((source) => source.id === post.id));
  const hidden = await publishFromCli();
  assert.equal(hidden.stats.rendered, hidden.stats.pages + 2, 'first publication must render every HTML/XML file');
  assert.equal(hidden.stats.reused, 0);
  assert.equal(hidden.stats.removed, 0);
  await publicText('/article-images/', 404);
  assert.ok(!(await publicText('/albums/')).text.includes('href="/article-images/"'));
  assert.ok(!(await publicText('/sitemap.xml')).text.includes('/article-images/'));
  await assert.rejects(stat(join(dist, 'article-images')), { code: 'ENOENT' });
  await api('admin/settings', { method: 'PUT', body: { article_gallery_enabled: '1',
    article_gallery_name: '文章影集', article_gallery_description: '封面与正文里的每一张图片。' } });
  const first = await publishFromApi();
  assert.ok(first.stats.rendered > 0 && first.stats.reused > 0, 'enabling gallery must reuse unrelated pages');
  for (const path of ['index.html', 'page/2/index.html', 'posts/integration/index.html', 'pages/about/index.html',
    'tags/rust/index.html', 'categories/technical/index.html', `albums/trip/${photo.id}/index.html`, 'feed.xml', 'sitemap.xml']) {
    const html = await readFile(join(dist, path), 'utf8');
    assert.ok(html.length > 50, path);
    assert.ok(!html.includes('/src/'), `${path} contains unbundled source URLs`);
  }
  const article = await readFile(join(dist, 'posts/integration/index.html'), 'utf8');
  assertMarkdownPublication(article, category);
  assert.ok(article.includes('<svg') && article.includes('data-comments'));
  assert.ok(article.includes(local.public_url));
  assert.ok(!article.includes('smoke-private-secret'));
  assert.ok(!article.includes('ai-smoke-private-key'));
  const imageHref = (id, url) => `/article-images/${id}/${createHash('sha256').update(url).digest('hex')}/`;
  const localImageHref = imageHref(post.id, local.public_url);
  const withdrawnImageHref = imageHref(withdrawn.id, withdrawn.cover_url);
  const gallery = (await publicText('/article-images/')).text;
  assert.ok(gallery.includes('文章影集') && gallery.includes('封面与正文里的每一张图片。'));
  assert.ok(gallery.includes(localImageHref) && gallery.includes(withdrawnImageHref));
  assert.equal(gallery.split(`href="${localImageHref}"`).length - 1, 1, 'cover and body image must deduplicate');
  assert.ok(!gallery.includes('private-cover') && !gallery.includes('private-body'), 'draft pictures must stay private');
  const detail = (await publicText(localImageHref)).text;
  assert.ok(detail.includes('阅读原文') && detail.includes('href="/posts/integration/"'));
  assert.ok((await publicText('/albums/')).text.includes('文章影集'));
  assert.ok(detail.includes('文章影集'));
  assert.ok((await publicText('/sitemap.xml')).text.includes(localImageHref));
  assert.equal((await publicText('/')).text, await readFile(join(dist, 'index.html'), 'utf8'));
  const servedArticle = await publicText('/posts/integration/');
  assert.equal(servedArticle.text, article, 'API must serve the newly published release without restarting');
  assert.match(servedArticle.response.headers.get('content-type'), /text\/html/);
  assert.equal(servedArticle.response.headers.get('cache-control'), 'no-cache');
  assert.equal((await publicText('/feed.xml')).text, await readFile(join(dist, 'feed.xml'), 'utf8'));
  await publicText('/posts/nonexistent/', 404);
  await publicText('/.render-cache.json', 404);
  await publicText('/.release-status/', 404);
  assert.ok(article.includes('rel="canonical"') && article.includes('property="og:title"'));
  assert.ok((await publicText('/')).text.includes('href="/categories/"'));
  const activeBuilds = await api('admin/builds');
  assert.equal(activeBuilds.active_release.release, first.release.split('/').at(-1));
  assert.equal(activeBuilds.content_pending, false);
  await publicText('/build/server/render.mjs', 404);
  await publicText('/dist-ai/worker.mjs', 404);
  assert.ok(article.includes('data-api-base=""'), 'PUBLIC_API_BASE must be read at publication time');
  assert.ok((await readFile(join(dist, 'feed.xml'), 'utf8')).includes(`${origin}/posts/integration/`));
  for (const asset of article.matchAll(/(?:src|href)="(\/assets\/[^"?#]+)"/g)) {
    assert.ok((await stat(join(dist, asset[1].slice(1)))).size > 0, `published asset missing: ${asset[1]}`);
    const { response } = await publicText(asset[1]);
    assert.ok(!response.headers.get('content-type')?.includes('text/html'), asset[1]);
  }

  // 相同内容再次 CLI 发布不重新渲染，所有公开文件内容和 mtime 都保持不变。
  const firstFiles = await fingerprint(dist);
  const repeated = await publishFromCli();
  assert.notEqual(repeated.release, first.release);
  assert.equal(repeated.stats.rendered, 0);
  assert.equal(repeated.stats.reused, repeated.stats.pages + 2);
  assert.equal(repeated.stats.removed, 0);
  assert.deepEqual(await fingerprint(dist), firstFiles, 'unchanged publication rewrote or retimestamped public files');

  // CLI 发布也能包含编译完成之后新增的文章。
  const cliAdded = await api('admin/posts', { method: 'POST', body: { title: 'CLI addition', slug: 'cli-added', content_md: 'CLI 新增正文', cover_url: 'https://example.com/cli-cover.png', status: 'published' }, status: 201 });
  const cliImageHref = imageHref(cliAdded.id, cliAdded.cover_url);
  const second = await publishFromCli();
  assert.notEqual(second.release, repeated.release);
  assert.ok(second.stats.rendered > 0 && second.stats.reused > 0);
  assert.ok((await readFile(join(dist, 'posts/cli-added/index.html'), 'utf8')).includes('CLI 新增正文'));
  assert.ok((await publicText(cliImageHref)).text.includes('阅读原文'));

  // 后台连续发布包含新增、修改和撤回；新 release 不得残留旧页面。
  const added = await api('admin/posts', { method: 'POST', body: { title: 'API addition', slug: 'api-added', summary: '固定摘要，用于验证仅正文更新', content_md: 'API 新增正文', status: 'published' }, status: 201 });
  await api(`admin/posts/${withdrawn.id}/unpublish`, { method: 'POST', revision: withdrawn.revision });
  const third = await publishFromApi();
  assert.notEqual(third.release, second.release);
  assert.ok(third.stats.removed > 0, 'withdrawal must remove pages from the release and cache');
  assert.ok((await readFile(join(dist, 'posts/api-added/index.html'), 'utf8')).includes('API 新增正文'));
  assert.ok((await publicText('/posts/api-added/')).text.includes('API 新增正文'));
  await assert.rejects(stat(join(dist, 'posts/second/index.html')), { code: 'ENOENT' });
  await publicText('/posts/second/', 404);
  await publicText(withdrawnImageHref, 404);
  assert.ok(!(await publicText('/article-images/')).text.includes(withdrawnImageHref));
  assert.ok(!(await readFile(join(dist, 'sitemap.xml'), 'utf8')).includes('/posts/second/'));
  const beforeBodyEdit = await fingerprint(dist);
  await api(`admin/posts/${added.id}`, { method: 'PUT', revision: added.revision, body: { content_md: 'API 再次更新正文' } });
  const { DatabaseSync } = await import('node:sqlite');
  // 固定为首次发布当天的不同时间，午夜运行测试也不改变 sitemap 的日期。
  const sameDayFixture = new DatabaseSync(db);
  try {
    sameDayFixture.prepare('UPDATE posts SET updated_at = ? WHERE id = ?')
      .run(`${added.updated_at.slice(0, 10)}T23:59:59Z`, added.id);
  } finally { sameDayFixture.close(); }
  const fourth = await publishFromApi();
  assert.notEqual(fourth.release, third.release);
  assert.equal(fourth.stats.rendered, 1, 'editing only body with a fixed summary and same-day updatedAt must render one article');
  assert.equal(fourth.stats.reused, fourth.stats.pages + 1);
  assert.equal(fourth.stats.removed, 0);
  assert.ok((await readFile(join(dist, 'posts/api-added/index.html'), 'utf8')).includes('API 再次更新正文'));
  assert.ok((await publicText('/posts/api-added/')).text.includes('API 再次更新正文'));
  const afterBodyEdit = await fingerprint(dist);
  assert.deepEqual(Object.keys(afterBodyEdit), Object.keys(beforeBodyEdit));
  for (const [path, previous] of Object.entries(beforeBodyEdit)) {
    if (path === 'posts/api-added/index.html') assert.notEqual(afterBodyEdit[path].sha256, previous.sha256, 'updated article must change');
    else assert.deepEqual(afterBodyEdit[path], previous, `body-only edit changed unrelated HTML/XML or assets: ${path}`);
  }

  // 硬删除已发布文章也必须清除公开页面和对应缓存条目。
  await api(`admin/posts/${cliAdded.id}`, { method: 'DELETE', revision: cliAdded.revision });
  const deleted = await publishFromApi();
  assert.ok(deleted.stats.removed > 0, 'deletion must remove pages from the release and cache');
  await assert.rejects(stat(join(dist, 'posts/cli-added/index.html')), { code: 'ENOENT' });
  await publicText('/posts/cli-added/', 404);
  await publicText(cliImageHref, 404);
  assert.ok(!(await publicText('/article-images/')).text.includes(cliImageHref));
  assert.ok(!(await readFile(join(dist, 'sitemap.xml'), 'utf8')).includes('/posts/cli-added/'));

  // 关闭后清理所有已发布相册页面与链接，再开启能从原文章重新生成。
  const visibleFiles = await fingerprint(dist);
  await api('admin/settings', { method: 'PUT', body: { article_gallery_enabled: '0' } });
  const disabled = await publishFromApi();
  assert.ok(disabled.stats.removed > 0 && disabled.stats.reused > 0);
  await publicText('/article-images/', 404);
  await publicText(localImageHref, 404);
  assert.ok(!(await publicText('/albums/')).text.includes('href="/article-images/"'));
  assert.ok(!(await publicText('/sitemap.xml')).text.includes('/article-images/'));
  await assert.rejects(stat(join(dist, 'article-images')), { code: 'ENOENT' });
  assert.deepEqual((await fingerprint(dist))['posts/integration/index.html'], visibleFiles['posts/integration/index.html']);
  await api('admin/settings', { method: 'PUT', body: { article_gallery_enabled: '1' } });
  await publishFromApi();
  assert.ok((await publicText(localImageHref)).text.includes('阅读原文'));

  // 无效运行时配置导致 CLI 失败，当前 release 与所有旧内容保持不变。
  const publishedSite = await existingSite(dist);
  const publishedCache = await existingCache(cache);
  const invalidConfigLog = await run(publisher, ['--db', db, '--web-dir', deployment], {
    environment: { ...env, BUILD_SITE_URL: 'https://example.com/unsupported-subpath' }, expectSuccess: false,
  });
  assert.match(invalidConfigLog, /BUILD_SITE_URL/, 'CLI must fail because of invalid runtime configuration');
  assert.deepEqual(await existingSite(dist), publishedSite, 'failed CLI publication changed active site');
  assert.deepEqual(await existingCache(cache), publishedCache, 'failed CLI publication changed private render cache');
  await unchangedCode();

  // 绕过正常 API 校验模拟遗留坏数据，后台失败也不能替换当前站点。
  const database = new DatabaseSync(db);
  try {
    database.prepare('UPDATE photos SET taken_at = ? WHERE id = ?').run('invalid-date', photo.id);
    const failed = await api('admin/build', { method: 'POST' });
    assert.equal(failed.ok, false, JSON.stringify(failed));
    assert.match(failed.log, /taken_?at|invalid.date/i, 'API must report invalid content rather than another failure');
    assert.deepEqual(await existingSite(dist), publishedSite, 'failed API publication changed active site');
    assert.deepEqual(await existingCache(cache), publishedCache, 'failed API publication changed private render cache');
    await unchangedCode();
    const history = await api('admin/builds');
    assert.equal(history.builds[0].ok, false, 'failed publication must be recorded');
  } finally {
    database.prepare('UPDATE photos SET taken_at = NULL WHERE id = ?').run(photo.id);
    database.close();
  }

  const admin = await fetch(`${origin}/admin/articles/${post.id}`);
  assert.equal(admin.status, 200);
  const adminHtml = await admin.text();
  const adminAssets = [...adminHtml.matchAll(/(?:src|href)="(\/admin\/assets\/[^"]+)"/g)];
  assert.ok(adminAssets.length > 0, 'admin deep link must contain bundled assets');
  for (const asset of adminAssets) {
    const response = await fetch(`${origin}${asset[1]}`);
    assert.equal(response.status, 200, asset[1]);
    assert.ok(!response.headers.get('content-type')?.includes('text/html'), asset[1]);
  }
  if (browserCheck) {
    const { validateBrowsers } = await import('./smoke/browser.mjs');
    await validateBrowsers({ api, origin, password: env.ADMIN_PASSWORD, category, publish: publishFromApi });
  }
  assert.deepEqual(await existingSite(join(web, 'dist')), originalSite, 'smoke test polluted project dist');
  assert.deepEqual(await existingCache(join(web, '.render-cache.json')), originalCache, 'smoke test polluted project render cache');
  console.log('smoke: passed (AI suggestions/streaming chat/SearXNG/private settings, metadata/color/KaTeX publication, local uploads and private S3 settings, article gallery hidden by default and toggle cleanup, isolated CRUD/comments/admin, public HTTP site and release switching, code compiled once, CLI/API publication, zero-render repeat, one-page body edit, unchanged artifacts/mtime, withdrawal/deletion cleanup, private cache and failure protection)');
} catch (error) {
  console.error(output);
  throw error;
} finally {
  if (server?.exitCode === null && server.pid) {
    const exited = new Promise((ok) => server.once('exit', ok));
    server.kill('SIGTERM');
    await exited;
  }
  await rm(temporary, { recursive: true, force: true });
}
