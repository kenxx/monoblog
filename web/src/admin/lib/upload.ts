/**
 * 图片上传：media/sign 选择本地或 S3 上传地址 → PUT → media/complete 登记。
 * 默认本地存储无需配置；已启用但失效的 S3 配置返回 503。
 */
import { ApiError, adminApi } from '../api/client';

export const S3_NOT_CONFIGURED_MSG = '文件上传失败：S3 配置不可用，请到后台设置检查配置，或停用 S3 使用本地存储。';

export interface UploadedImage {
  url: string;
  key: string;
}

export async function signPutComplete(
  blob: Blob,
  filename: string,
  albumSlug?: string,
  kind: 'image' | 'file' = 'image',
): Promise<UploadedImage> {
  let sign;
  try {
    sign = await adminApi.signMedia({
      filename,
      content_type: blob.type || 'application/octet-stream',
      kind,
      ...(albumSlug ? { album_slug: albumSlug } : {}),
    });
  } catch (err) {
    if (err instanceof ApiError && err.status === 503) {
      throw new Error(S3_NOT_CONFIGURED_MSG);
    }
    throw new Error(`文件上传失败：${err instanceof Error ? err.message : String(err)}`);
  }
  let put: Response;
  try {
    put = await fetch(sign.upload_url, {
      method: 'PUT',
      credentials: 'same-origin',
      headers: { 'Content-Type': blob.type || 'application/octet-stream' },
      body: blob,
    });
  } catch (err) {
    throw new Error(`文件上传失败：${err instanceof Error ? err.message : String(err)}`);
  }
  if (!put.ok) {
    throw new Error(`文件上传失败（HTTP ${put.status}）`);
  }
  try {
    await adminApi.completeMedia({
      key: sign.key,
      url: sign.public_url,
      kind,
      size: blob.size,
    });
  } catch (err) {
    throw new Error(`文件上传失败：登记文件时出错，${err instanceof Error ? err.message : String(err)}`);
  }
  return { url: sign.public_url, key: sign.key };
}

/** 文章插图：单文件直传。 */
export function uploadPostImage(file: File): Promise<UploadedImage> {
  return signPutComplete(file, file.name);
}

/* ---------------- 相册照片：三档直传 ---------------- */

async function loadBitmap(file: File): Promise<ImageBitmap | HTMLImageElement> {
  // imageOrientation: 'from-image' 让浏览器按 EXIF 纠正方向，避免手机照片躺倒。
  if (typeof createImageBitmap === 'function') {
    try {
      return await createImageBitmap(file, { imageOrientation: 'from-image' });
    } catch {
      /* 使用 Image 兼容不支持此图片格式的 ImageBitmap 实现 */
    }
  }
  return new Promise<HTMLImageElement>((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('图片解码失败'));
    };
    img.src = url;
  });
}

function drawScaled(bmp: ImageBitmap | HTMLImageElement, maxEdge: number): HTMLCanvasElement {
  const scale = Math.min(1, maxEdge / Math.max(bmp.width, bmp.height));
  const w = Math.max(1, Math.round(bmp.width * scale));
  const h = Math.max(1, Math.round(bmp.height * scale));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 不可用');
  ctx.drawImage(bmp, 0, 0, w, h);
  return canvas;
}

function canvasToBlob(canvas: HTMLCanvasElement, type: string): Promise<Blob> {
  const outType = type === 'image/png' || type === 'image/webp' ? type : 'image/jpeg';
  return new Promise((resolve, reject) => {
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('缩略图生成失败'))), outType, 0.85);
  });
}

function extFor(type: string): string {
  if (type === 'image/png') return 'png';
  if (type === 'image/webp') return 'webp';
  return 'jpg';
}

export interface AlbumVariants {
  /** 原图 */
  original: UploadedImage;
  /** 大图预览（长边 ~1600px），照片记录的 url 指向它 */
  large: UploadedImage;
  /** 网格小图（长边 ~480px），照片记录的 thumb_url 指向它 */
  thumb: UploadedImage;
}

/**
 * 相册照片上传：前端生成 large(~1600px)/thumb(~480px) 两档缩略图，
 * 连同原图共三份，分别 sign → PUT → complete，存储到 album/ 前缀。
 */
export async function uploadAlbumPhoto(
  albumSlug: string,
  file: File,
  onStep?: (step: string) => void,
): Promise<AlbumVariants> {
  onStep?.('正在生成缩略图…');
  const bmp = await loadBitmap(file);
  // 非JPEG可能含透明像素，派生预览不能统一压成不透明JPEG。
  const previewType =
    file.type === 'image/jpeg'
      ? 'image/jpeg'
      : ['image/png', 'image/apng'].includes(file.type)
        ? 'image/png'
        : 'image/webp';
  const ext = extFor(previewType);
  const originalExtension = file.name.includes('.') ? (file.name.split('.').pop() ?? '') : '';
  const originalExt = /^[a-zA-Z0-9]{1,10}$/.test(originalExtension) ? originalExtension.toLowerCase() : ext;
  const base = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  let largeBlob: Blob;
  let thumbBlob: Blob;
  try {
    largeBlob = await canvasToBlob(drawScaled(bmp, 1600), previewType);
    thumbBlob = await canvasToBlob(drawScaled(bmp, 480), previewType);
  } finally {
    if ('close' in bmp) bmp.close();
  }

  onStep?.('正在上传原图…');
  const original = await signPutComplete(file, `${base}-orig.${originalExt}`, albumSlug);
  onStep?.('正在上传大图…');
  const large = await signPutComplete(largeBlob, `${base}-large.${extFor(largeBlob.type)}`, albumSlug);
  onStep?.('正在上传小图…');
  const thumb = await signPutComplete(thumbBlob, `${base}-thumb.${extFor(thumbBlob.type)}`, albumSlug);
  return { original, large, thumb };
}
