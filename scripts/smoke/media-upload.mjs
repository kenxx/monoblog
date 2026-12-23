/** HTTP 二进制预处理、直传、原件校验与媒体登记，不调用前端 mock。 */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { basename, extname, join, resolve } from 'node:path';
import { sha256 } from './media-environment.mjs';

const MIME = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', apng: 'image/png', gif: 'image/gif',
  webp: 'image/webp', avif: 'image/avif', bmp: 'image/bmp', ico: 'image/vnd.microsoft.icon',
  heic: 'image/heic', heif: 'image/heif', tif: 'image/tiff', tiff: 'image/tiff',
  mov: 'video/quicktime', mp4: 'video/mp4', webm: 'video/webm' };
export const mediaMime = (path) => MIME[extname(path).slice(1).toLowerCase()];
export const isVideo = (entry) => mediaMime(entry.path)?.startsWith('video/');
const isAnimated = (entry) => entry.expected?.frames > 1 && /\.(gif|webp|apng)$/i.test(entry.path);

export async function readFixture(directory, entry) {
  const path = resolve(directory, entry.path);
  assert.ok(path.startsWith(`${resolve(directory)}/`), `fixture escapes directory: ${entry.path}`);
  assert.ok(mediaMime(entry.path), `unknown MIME for ${entry.path}`);
  const bytes = await readFile(path);
  const hash = sha256(bytes);
  if (hash === entry.sha256 || entry.url || !entry.recipe) {
    assert.equal(bytes.length, entry.bytes, `fixture size changed: ${entry.path}`);
    assert.equal(hash, entry.sha256, `fixture hash changed: ${entry.path}`);
  } else {
    // Local derivations can encode differently across toolchains. The verifier
    // decodes them and checks format and dimensions, then records their hash.
    const report = JSON.parse(await readFile(join(directory, 'verification.json'), 'utf8'));
    const verified = report.files?.find((file) => file.path === entry.path);
    assert.equal(verified?.sha256, hash, `verify the generated fixture again: ${entry.path}`);
  }
  return bytes;
}

export function createMediaUploader(context, album) {
  let uploads = 0;
  async function prepare(bytes, kind) {
    const response = await context.http(`/api/admin/media/prepare/${kind}`, { method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream' }, body: bytes });
    assert.match(response.headers.get('content-type'), /^multipart\/form-data;/);
    const parts = await response.formData();
    assert.equal(typeof parts.get('metadata'), 'string', 'metadata must be a normal multipart field');
    const metadata = JSON.parse(parts.get('metadata'));
    const asset = (name, mime) => {
      const blob = parts.get(name);
      assert.ok(blob instanceof Blob && blob.size > 0, `missing prepared ${name}`);
      assert.equal(blob.type, mime, `unexpected prepared MIME for ${name}`);
      return blob;
    };
    const result = { large: asset('large', 'image/webp'), thumb: asset('thumb', 'image/webp'), metadata };
    if (kind === 'video') {
      result.video = asset('video', 'video/mp4');
      assert.ok(Number.isSafeInteger(metadata.duration_ms) && metadata.duration_ms > 0 && metadata.duration_ms <= 120000);
    }
    return result;
  }
  async function upload(bytes, filename, mime, kind = 'image', original = false) {
    const body = bytes instanceof Blob ? Buffer.from(await bytes.arrayBuffer()) : bytes;
    const signed = await context.api('admin/media/sign', { method: 'POST', body: {
      filename: `${++uploads}-${filename}`, content_type: mime, kind, album_slug: album.slug,
    } });
    assert.ok(signed.upload_url.startsWith('/api/admin/media/local/'), 'media smoke must never upload to S3');
    assert.ok(signed.public_url.startsWith('/uploads/'));
    await context.http(signed.upload_url, { method: 'PUT', headers: { 'Content-Type': mime }, body, status: 204 });
    await context.api('admin/media/complete', { method: 'POST', body: { key: signed.key, url: signed.public_url, kind, size: body.length }, status: 201 });
    const fetched = await context.http(signed.public_url, { authenticated: false });
    const served = Buffer.from(await fetched.arrayBuffer());
    assert.equal(sha256(served), sha256(body), `HTTP upload bytes changed: ${filename}`);
    assert.equal(sha256(await readFile(join(context.directory, 'data/uploads', signed.key))), sha256(body), `local original changed: ${filename}`);
    assert.equal(fetched.headers.get('x-content-type-options'), 'nosniff');
    if (!original) assert.equal(fetched.headers.get('content-type').split(';')[0], mime, `derived HTTP MIME: ${filename}`);
    if (mime === 'image/webp') {
      assert.equal(served.subarray(0, 4).toString('ascii'), 'RIFF');
      assert.equal(served.subarray(8, 12).toString('ascii'), 'WEBP');
    }
    if (mime === 'video/mp4' && !original) {
      assert.equal(served.subarray(4, 8).toString('ascii'), 'ftyp');
      const range = await context.http(signed.public_url, { authenticated: false, headers: { Range: 'bytes=0-31' }, status: 206 });
      assert.equal(range.headers.get('content-range'), `bytes 0-31/${body.length}`);
      assert.deepEqual(Buffer.from(await range.arrayBuffer()), body.subarray(0, 32));
    }
    return { key: signed.key, url: signed.public_url };
  }
  async function image(entry, bytes) {
    const prepared = await prepare(bytes, 'image');
    const original = await upload(bytes, `original-${basename(entry.path)}`, mediaMime(entry.path), 'image', true);
    const large = await upload(prepared.large, `${uploads}-large.webp`, 'image/webp');
    const thumb = await upload(prepared.thumb, `${uploads}-thumb.webp`, 'image/webp');
    return { original, large: isAnimated(entry) ? original : large, thumb };
  }
  async function video(entry, bytes) {
    const prepared = await prepare(bytes, 'video');
    const original = await upload(bytes, `original-${basename(entry.path)}`, mediaMime(entry.path), 'file', true);
    const playable = await upload(prepared.video, `${uploads}-play.mp4`, 'video/mp4', 'file');
    const large = await upload(prepared.large, `${uploads}-large.webp`, 'image/webp');
    const thumb = await upload(prepared.thumb, `${uploads}-thumb.webp`, 'image/webp');
    return { original, playable, large, thumb, durationMs: prepared.metadata.duration_ms };
  }
  async function register(caption, mediaType, variants, motion) {
    const photo = await context.api(`admin/albums/${album.id}/photos`, { method: 'POST', status: 201, body: {
      s3_key: variants.original.key, url: variants.large.url, thumb_url: variants.thumb.url, caption,
      media_type: mediaType, original_url: variants.original.url,
      video_url: (motion ?? variants).playable?.url ?? '', motion_original_url: motion?.original.url ?? '',
      duration_ms: (motion ?? variants).durationMs ?? null,
    } });
    assert.equal(photo.media_type, mediaType);
    assert.equal(photo.original_url, variants.original.url);
    return photo;
  }
  return { image, video, register };
}
