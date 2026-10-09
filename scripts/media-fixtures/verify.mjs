/** 解码并验证格式，避免仅凭扩展名把测试文件当成目标格式。 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { directory, digest, fixtureDirectory, fixturePath, manifest, run } from './support.mjs';

const orientations = ['Undefined', 'TopLeft', 'TopRight', 'BottomRight', 'BottomLeft',
  'LeftTop', 'RightTop', 'RightBottom', 'LeftBottom'];

function requireValue(ok, name, property) {
  if (!ok) throw new Error(`${name}: unexpected ${property}`);
}

async function imageInfo(path, expected, name) {
  const { stdout } = await run('magick', ['identify', '-format',
    '%m|%w|%h|%z|%[opaque]|%n|%[interlace]|%[orientation]\n', path], { timeout: 90_000 });
  const first = stdout.trim().split('\n')[0].split('|');
  const result = { format: first[0], width: Number(first[1]), height: Number(first[2]),
    depth: Number(first[3]), transparent: first[4] === 'False', frames: Number(first[5]),
    interlace: first[6], orientation: orientations.indexOf(first[7]) };
  if (expected.apng) {
    // ImageMagick can expose only the first PNG frame; validate APNG independently.
    const bytes = await readFile(path);
    let frames = null;
    for (let offset = 8; offset + 12 <= bytes.length;) {
      const size = bytes.readUInt32BE(offset);
      if (offset + size + 12 > bytes.length) throw new Error(`${name}: malformed PNG chunk`);
      if (bytes.toString('ascii', offset + 4, offset + 8) === 'acTL' && size === 8) {
        frames = bytes.readUInt32BE(offset + 8);
        break;
      }
      offset += size + 12;
    }
    requireValue(frames === expected.frames, name, 'APNG acTL frame count');
    const probe = await run('ffprobe', ['-v', 'error', '-count_frames', '-show_entries',
      'stream=codec_name,nb_read_frames', '-of', 'json', path], { timeout: 90_000 });
    const stream = JSON.parse(probe.stdout).streams[0];
    requireValue(stream?.codec_name === 'apng' && Number(stream.nb_read_frames) === frames, name, 'APNG decoded frames');
    result.frames = frames;
    result.animationCodec = stream.codec_name;
    await run('ffmpeg', ['-v', 'error', '-i', path, '-f', 'null', '-'], { timeout: 90_000 });
  }
  if (expected.frameSizes) {
    result.frameSizes = stdout.trim().split('\n').map((line) => {
      const fields = line.split('|');
      return `${fields[1]}x${fields[2]}`;
    });
    requireValue(JSON.stringify(result.frameSizes) === JSON.stringify(expected.frameSizes), name, 'ICO frame sizes');
  }
  requireValue(expected.format.includes(result.format), name, 'format');
  for (const property of ['width', 'height', 'depth', 'frames', 'orientation', 'interlace', 'transparent']) {
    if (expected[property] !== undefined) requireValue(result[property] === expected[property], name, property);
  }
  // Force complete pixel decoding as well as header inspection.
  await run('magick', [path, 'null:'], { timeout: 90_000 });
  return result;
}

async function videoInfo(path, expected, name) {
  const { stdout } = await run('ffprobe', ['-v', 'error', '-select_streams', 'v:0',
    '-show_entries', 'stream=codec_name,codec_tag_string,width,height:format=duration', '-of', 'json', path], { timeout: 90_000 });
  const info = JSON.parse(stdout);
  const video = info.streams[0];
  const result = { codec: video?.codec_name, codecTag: video?.codec_tag_string,
    width: video?.width, height: video?.height, duration: Number(info.format?.duration) };
  for (const property of ['codec', 'width', 'height']) requireValue(result[property] === expected[property], name, property);
  requireValue(Math.abs(result.duration - expected.duration) < 0.06, name, 'duration');
  await run('ffmpeg', ['-v', 'error', '-i', path, '-map', '0:v:0', '-f', 'null', '-'], { timeout: 90_000 });
  return result;
}

async function livePhotoInfo(base) {
  const pair = manifest.livePhotoPair;
  const still = fixturePath(base, pair.still);
  const motion = fixturePath(base, pair.motion);
  const { stdout } = await run('ffprobe', ['-v', 'error', '-show_entries',
    'format_tags=com.apple.quicktime.content.identifier:stream=codec_type,codec_tag_string', '-of', 'json', motion]);
  const info = JSON.parse(stdout);
  const identifier = info.format?.tags?.['com.apple.quicktime.content.identifier'];
  requireValue(identifier === pair.contentIdentifier, pair.motion, 'Live Photo content identifier');
  requireValue(info.streams.some((stream) => stream.codec_type === 'data' && stream.codec_tag_string === 'mebx'),
    pair.motion, 'Apple timed metadata track');
  requireValue((await readFile(still)).includes(Buffer.from(identifier)), pair.still, 'matching metadata UUID');
  let stillValidation = 'UUID bytes in original HEIC metadata; ImageIO tag 17 confirmed when fixtures were collected';
  if (process.platform === 'darwin') {
    const cache = resolve(tmpdir(), 'monoblog-fixture-swift-cache');
    await mkdir(cache, { recursive: true });
    const makerNote = await run('swift', ['-module-cache-path', cache,
      resolve(directory, 'live-photo-metadata.swift'), still], { timeout: 90_000 });
    requireValue(makerNote.stdout.trim() === identifier, pair.still, 'Apple MakerNote 17');
    stillValidation = 'ImageIO Apple MakerNote 17';
  }
  return { contentIdentifier: identifier, matching: 'metadata', stillValidation };
}

async function verify(base, exact) {
  const files = [];
  for (const file of manifest.files) {
    const path = fixturePath(base, file.path);
    const sha256 = await digest(path);
    const referenceMatches = sha256 === file.sha256;
    if (!referenceMatches && (file.url || exact)) throw new Error(`SHA-256 mismatch: ${file.path}`);
    if (!referenceMatches) console.warn(`derived hash differs from reference tools: ${file.path}`);
    const details = file.expected.codec ? await videoInfo(path, file.expected, file.path)
      : await imageInfo(path, file.expected, file.path);
    files.push({ path: file.path, sha256, referenceMatches, ...details });
    console.log(`verified ${file.path}`);
  }
  const report = { files, livePhoto: await livePhotoInfo(base) };
  await writeFile(fixturePath(base, 'verification.json'), `${JSON.stringify(report, null, 2)}\n`);
  console.log(`Verified ${files.length} files and matching native Live Photo metadata. Report: ${resolve(base, 'verification.json')}`);
}

const args = process.argv.slice(2);
await verify(fixtureDirectory(args), args.includes('--exact')).catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
