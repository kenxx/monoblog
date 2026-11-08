import { adminApi } from '../api/client';
import type { AlbumMediaType } from '../api/client';
import { signPutComplete, uploadAlbumPhoto } from './upload';
import type { AlbumVariants, UploadedImage } from './upload';

export interface AlbumUploadItem {
  kind: AlbumMediaType;
  name: string;
  file: File;
  motion?: File;
}
export interface AlbumMediaResult extends AlbumVariants {
  mediaType: AlbumMediaType;
  video?: UploadedImage;
  motionOriginal?: UploadedImage;
  durationMs?: number;
}
const IMAGE_TYPES: Record<string, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  apng: 'image/png',
  webp: 'image/webp',
  gif: 'image/gif',
  avif: 'image/avif',
  bmp: 'image/bmp',
  ico: 'image/vnd.microsoft.icon',
  heic: 'image/heic',
  heif: 'image/heif',
  tif: 'image/tiff',
  tiff: 'image/tiff',
};
const VIDEO_TYPES: Record<string, string> = {
  mp4: 'video/mp4',
  mov: 'video/quicktime',
  webm: 'video/webm',
  m4v: 'video/mp4',
};
const MAX_FILE_BYTES = 50 * 1024 * 1024;
function extension(file: File): string {
  return file.name.split('.').at(-1)?.toLowerCase() ?? '';
}
function basename(file: File): string {
  return file.name.replace(/\.[^.]+$/, '').toLocaleLowerCase();
}

/** Apple原件导出的同名静态图+MOV组成一条实况；孤立MOV仍按视频导入。 */
export function planAlbumUploads(files: File[]): AlbumUploadItem[] {
  const seen = new Set<string>();
  for (const file of files) {
    if (!IMAGE_TYPES[extension(file)] && !VIDEO_TYPES[extension(file)]) {
      throw new Error(`「${file.name}」格式不支持，请选择照片、Live Photo 原件或短视频。`);
    }
    if (!file.size) throw new Error(`「${file.name}」是空文件`);
    if (file.size > MAX_FILE_BYTES) throw new Error(`「${file.name}」超过单文件 50 MB 限制`);
    const name = file.name.toLocaleLowerCase();
    if (seen.has(name)) throw new Error(`「${file.name}」文件名重复，请分批上传或改名以免配错实况照片。`);
    seen.add(name);
  }
  const used = new Set<File>();
  const pairs = new Map<File, File>();
  for (const photo of files.filter((file) => ['jpg', 'jpeg', 'heic', 'heif'].includes(extension(file)))) {
    const motion = files.find((file) => extension(file) === 'mov' && basename(file) === basename(photo));
    if (motion) {
      if (used.has(motion)) throw new Error(`「${photo.name}」存在多个同名照片，无法确定 Live Photo 配对。`);
      pairs.set(photo, motion);
      used.add(motion);
    }
  }
  const result: AlbumUploadItem[] = [];
  for (const file of files) {
    if (used.has(file)) continue;
    const motion = pairs.get(file);
    result.push({
      kind: motion ? 'live_photo' : IMAGE_TYPES[extension(file)] ? 'image' : 'video',
      name: motion ? `${file.name} + ${motion.name}` : file.name,
      file,
      ...(motion ? { motion } : {}),
    });
  }
  return result;
}

function typedBlob(file: File): Blob {
  return file.type ? file : new Blob([file], { type: IMAGE_TYPES[extension(file)] || VIDEO_TYPES[extension(file)] });
}
function uploadName(file: File, suffix: string): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 8)}-${suffix}.${extension(file)}`;
}

/** 动态原件作为播放图片，网格仍用静态小图，避免GIF/APNG/WebP被Canvas拍平成一帧。 */
async function animatedImage(file: File): Promise<boolean> {
  if (extension(file) === 'gif') return true;
  const png = ['png', 'apng'].includes(extension(file));
  if (!png && extension(file) !== 'webp') return false;
  const signature = new Uint8Array(await file.slice(0, 12).arrayBuffer());
  const ascii = (bytes: Uint8Array) => String.fromCharCode(...bytes);
  if (
    png
      ? ascii(signature.slice(0, 8)) !== '\u0089PNG\r\n\u001a\n'
      : ascii(signature.slice(0, 4)) !== 'RIFF' || ascii(signature.slice(8, 12)) !== 'WEBP'
  )
    return false;
  let offset = png ? 8 : 12;
  // 只读chunk头并跳过payload，大ICC/文本块不会掩盖动画标记，文本内容也不会误命中。
  while (offset + 8 <= file.size) {
    const header = new Uint8Array(await file.slice(offset, offset + 8).arrayBuffer());
    const view = new DataView(header.buffer);
    const length = view.getUint32(png ? 0 : 4, !png);
    const name = ascii(header.slice(png ? 4 : 0, png ? 8 : 4));
    const next = offset + 8 + length + (png ? 4 : length % 2);
    if (next > file.size) return false;
    if (png && name === 'acTL') return length === 8;
    if (!png && name === 'ANIM') return length === 6;
    if (!png && name === 'VP8X' && length === 10) {
      const flags = new Uint8Array(await file.slice(offset + 8, offset + 9).arrayBuffer());
      if ((flags[0]! & 0x02) !== 0) return true;
    }
    if (png && (name === 'IDAT' || name === 'IEND')) return false;
    offset = next;
  }
  return false;
}

async function imageVariants(slug: string, file: File, step?: (step: string) => void): Promise<AlbumVariants> {
  const animated = await animatedImage(file);
  const native = !['heic', 'heif', 'tif', 'tiff'].includes(extension(file));
  if (native) {
    try {
      const nativeFile = file.type
        ? file
        : new File([file], file.name, {
            type: IMAGE_TYPES[extension(file)],
            lastModified: file.lastModified,
          });
      const variants = await uploadAlbumPhoto(slug, nativeFile, step);
      if (animated) variants.large = variants.original;
      return variants;
    } catch (error) {
      // 只在上传前的解码失败走服务端；网络/登记失败不能再次上传重复原件。
      if (!(error instanceof Error) || error.message !== '图片解码失败') throw error;
    }
  }
  step?.('正在转换照片并生成预览…');
  const prepared = await adminApi.prepareAlbumMedia(file, 'image');
  step?.('正在保存照片原件…');
  const original = await signPutComplete(typedBlob(file), uploadName(file, 'orig'), slug);
  const base = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  step?.('正在上传照片预览…');
  const large = await signPutComplete(prepared.large, `${base}-large.webp`, slug);
  const thumb = await signPutComplete(prepared.thumb, `${base}-thumb.webp`, slug);
  return { original, large: animated ? original : large, thumb };
}

export async function uploadAlbumMedia(
  slug: string,
  item: AlbumUploadItem,
  step?: (step: string) => void,
): Promise<AlbumMediaResult> {
  if (item.kind === 'image') return { ...(await imageVariants(slug, item.file, step)), mediaType: 'image' };
  const motion = item.kind === 'live_photo' ? item.motion : item.file;
  if (!motion) throw new Error('Live Photo 缺少配套 MOV 视频');
  step?.('正在转换视频并生成封面…');
  const prepared = await adminApi.prepareAlbumMedia(motion, 'video');
  if (!prepared.video) throw new Error('视频转换没有返回可播放文件');
  // 所有转换先于原件保存，视频解码失败不会留下半条相册记录。
  const variants = item.kind === 'live_photo' ? await imageVariants(slug, item.file, step) : null;
  step?.('正在上传视频原件…');
  const motionOriginal = await signPutComplete(typedBlob(motion), uploadName(motion, 'orig'), slug, 'file');
  const base = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  step?.('正在上传可播放视频…');
  const video = await signPutComplete(prepared.video, `${base}-play.mp4`, slug, 'file');
  const original = variants?.original ?? motionOriginal;
  const large = variants?.large ?? (await signPutComplete(prepared.large, `${base}-large.webp`, slug));
  const thumb = variants?.thumb ?? (await signPutComplete(prepared.thumb, `${base}-thumb.webp`, slug));
  return {
    original,
    large,
    thumb,
    mediaType: item.kind,
    video,
    ...(variants ? { motionOriginal } : {}),
    ...(prepared.durationMs !== undefined ? { durationMs: prepared.durationMs } : {}),
  };
}
