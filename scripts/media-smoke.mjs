/** 真实素材上的隔离媒体 HTTP / 发布验证；--preview 保留临时服务至 Ctrl+C。 */
import assert from 'node:assert/strict';
import { lstat, readFile, realpath, stat } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createMediaEnvironment, existingFile, existingSite, fingerprint } from './smoke/media-environment.mjs';
import { createMediaUploader, isVideo, readFixture } from './smoke/media-upload.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const preview = process.argv.includes('--preview');
assert.ok(process.argv.slice(2).every((arg) => arg === '--preview'), 'usage: node scripts/media-smoke.mjs [--preview]');
const stop = new AbortController();
const interrupt = () => stop.abort(new Error('media smoke interrupted'));
process.once('SIGINT', interrupt);
process.once('SIGTERM', interrupt);
let context;

function publicationStats(result) {
  assert.equal(result.ok, true, JSON.stringify(result));
  for (const name of ['pages', 'warnings', 'rendered', 'reused', 'removed']) {
    assert.ok(Number.isSafeInteger(result[name]) && result[name] >= 0, `invalid build ${name}: ${JSON.stringify(result)}`);
  }
  assert.equal(result.warnings, 0);
  assert.equal(result.rendered + result.reused, result.pages + 2);
  return result;
}

async function assertPublishedPhotos(album, photos) {
  const publicAlbum = `/albums/${encodeURIComponent(album.slug)}/`;
  const grid = await (await context.http(publicAlbum, { authenticated: false })).text();
  assert.ok(grid.includes('媒体格式测试'));
  assert.ok(!grid.includes('<video'), 'album grid must only show static posters');
  for (const photo of photos) {
    assert.ok(grid.includes(`src="${photo.thumb_url}"`), `missing grid thumbnail: ${photo.caption}`);
    const result = await context.http(`${publicAlbum}${photo.id}/`, { authenticated: false });
    assert.match(result.headers.get('content-type'), /text\/html/);
    const html = await result.text();
    assert.ok(html.includes(`href="${photo.original_url}" download=""`), `missing original link: ${photo.caption}`);
    if (photo.media_type === 'image') {
      assert.ok(html.includes(`<img src="${photo.url}"`), `missing preview: ${photo.caption}`);
      assert.ok(!html.includes('<video'));
    } else {
      assert.ok(html.includes(`<video src="${photo.video_url}" poster="${photo.url}"`), `missing player source/poster: ${photo.caption}`);
      assert.ok(/<video[^>]*controls=""[^>]*playsInline=""[^>]*preload="metadata"/.test(html));
      assert.ok(!/<video[^>]*autoplay/i.test(html), 'published videos must wait for user playback');
      if (photo.media_type === 'live_photo') {
        assert.ok(/<video[^>]*muted=""[^>]*loop=""/.test(html));
        assert.ok(html.includes(`href="${photo.motion_original_url}" download=""`));
        assert.ok(html.includes('播放实况'));
      }
    }
  }
  return publicAlbum;
}

try {
  const fixtures = join(root, 'data/test-media');
  const manifest = JSON.parse(await readFile(join(root, 'scripts/media-fixtures/manifest.json'), 'utf8'));
  assert.equal(manifest.version, 1);
  assert.ok(Array.isArray(manifest.files) && manifest.files.length > 0, 'fixture manifest is empty');
  const entries = new Map(manifest.files.map((entry) => [entry.path, entry]));
  assert.equal(entries.size, manifest.files.length, 'duplicate manifest paths');
  const still = entries.get(manifest.livePhotoPair?.still);
  const motion = entries.get(manifest.livePhotoPair?.motion);
  assert.ok(still && motion, 'manifest must contain the original HEIC + MOV Live Photo pair');
  assert.equal(dirname(still.path), dirname(motion.path));
  assert.equal(still.path.replace(/\.[^.]+$/, '').toLowerCase(), motion.path.replace(/\.[^.]+$/, '').toLowerCase());
  const web = join(root, 'web');
  const originalSite = await existingSite(join(web, 'dist'));
  const originalCache = await existingFile(join(web, '.render-cache.json'));
  const originalBuild = await fingerprint(join(web, 'build'));
  context = await createMediaEnvironment(root, stop.signal);
  const deployedBuild = await fingerprint(join(context.deployment, 'build'));
  const album = await context.api('admin/albums', { method: 'POST', status: 201, body: {
    name: '媒体格式测试', slug: 'media-format-test',
    description: 'JPEG、PNG、GIF、WebP、AVIF、HEIC/HEIF、TIFF、BMP、ICO、Live Photo 与短视频。素材：Dave Perrett（MIT）、Kaede Fujisaki（CC BY-SA 4.0）、Ryo Hirafuji（CC BY 4.0）、thun888（MIT）。许可与原始来源见 scripts/media-fixtures/manifest.json，仅用于项目兼容性验证。',
  } });
  const upload = createMediaUploader(context, album);
  const photos = [];
  for (const entry of manifest.files) {
    stop.signal.throwIfAborted();
    if (entry.path === motion.path) continue;
    console.log(`media smoke: ${entry.path}`);
    const bytes = await readFixture(fixtures, entry);
    if (entry.path === still.path) {
      const stillVariants = await upload.image(entry, bytes);
      const videoVariants = await upload.video(motion, await readFixture(fixtures, motion));
      photos.push(await upload.register(`${entry.path} + ${motion.path} · Live Photo`, 'live_photo', stillVariants, videoVariants));
    } else if (isVideo(entry)) {
      photos.push(await upload.register(entry.path, 'video', await upload.video(entry, bytes)));
    } else {
      photos.push(await upload.register(entry.path, 'image', await upload.image(entry, bytes)));
    }
  }
  // 同一个真实 MOV 单独导入应是视频；不会以只有 MOV 的条目伪造 Live Photo。
  console.log(`media smoke: ${motion.path} (standalone video)`);
  photos.push(await upload.register(`${motion.path} · 孤立 MOV 视频`, 'video', await upload.video(motion, await readFixture(fixtures, motion))));
  assert.equal(photos.length, manifest.files.length, 'one Live Photo pair plus a standalone MOV should preserve manifest coverage');
  const stored = (await context.api(`admin/albums/${album.id}/photos`)).photos;
  assert.equal(stored.length, photos.length);
  assert.equal(stored.filter((photo) => photo.media_type === 'live_photo').length, 1);
  const coverPhoto = photos.find((photo) => photo.media_type === 'video');
  await context.api(`admin/albums/${album.id}/cover`, { method: 'POST', body: { photo_id: coverPhoto.id } });
  const listed = (await context.api('admin/albums')).albums.find((item) => item.id === album.id);
  assert.equal(listed.cover_url, coverPhoto.thumb_url || coverPhoto.url, 'video album cover must use a poster image');
  const first = publicationStats(await context.api('admin/build', { method: 'POST' }));
  assert.equal(first.rendered, first.pages + 2);
  assert.equal(first.reused, 0);
  const albumUrl = await assertPublishedPhotos(album, photos);
  const dist = join(context.deployment, 'dist');
  assert.ok((await lstat(dist)).isSymbolicLink());
  const files = await fingerprint(dist);
  const cache = JSON.parse(await readFile(join(context.deployment, '.render-cache.json'), 'utf8'));
  assert.equal(cache.release, await realpath(dist));
  assert.equal((await stat(join(context.deployment, '.render-cache.json'))).mode & 0o777, 0o600);
  assert.equal(Object.keys(cache.pages).length, first.pages + 2);
  const repeated = publicationStats(await context.api('admin/build', { method: 'POST' }));
  assert.equal(repeated.rendered, 0, 'identical media publication must reuse every HTML/XML file');
  assert.equal(repeated.reused, repeated.pages + 2);
  assert.equal(repeated.removed, 0);
  assert.deepEqual(await fingerprint(dist), files, 'cache hit must preserve public bytes and mtime');
  assert.deepEqual(await fingerprint(join(context.deployment, 'build')), deployedBuild, 'content publication rebuilt deployment code');
  assert.deepEqual(await fingerprint(join(web, 'build')), originalBuild, 'media smoke changed project code artifacts');
  assert.deepEqual(await existingSite(join(web, 'dist')), originalSite, 'media smoke polluted project dist');
  assert.deepEqual(await existingFile(join(web, '.render-cache.json')), originalCache, 'media smoke polluted project cache');
  console.log(`media smoke: passed (${manifest.files.length} real files, ${photos.length} photos, SHA-256 originals, WebP/MP4 MIME, video Range 206, native static players, zero-render repeat)`);
  if (preview) {
    console.log(JSON.stringify({ origin: context.origin, password: context.password,
      albumUrl: `/admin/albums/${album.id}`, publicAlbumUrl: albumUrl, directory: context.directory }));
    console.log('media preview: temporary API retained; press Ctrl+C to stop and remove all temporary data');
    if (!stop.signal.aborted) await new Promise((done) => stop.signal.addEventListener('abort', done, { once: true }));
  }
} catch (error) {
  if (context) console.error(context.log());
  if (stop.signal.aborted) process.exitCode = 130;
  else throw error;
} finally {
  process.removeListener('SIGINT', interrupt);
  process.removeListener('SIGTERM', interrupt);
  await context?.cleanup();
}
