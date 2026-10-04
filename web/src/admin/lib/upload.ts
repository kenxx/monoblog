/**
 * 图片上传工具：media/sign 拿 presigned URL → PUT 直传 S3 → media/complete 登记。
 * S3 未配置时后端返回 503，这里翻译成明确的中文错误。
 */
import { ApiError, adminApi } from '../api/client';

export const S3_NOT_CONFIGURED_MSG =
  '图床未配置：服务器未启用 S3，无法上传图片。请先在服务器配置 S3（或联系管理员），再试一次。';

export interface UploadedImage {
  url: string;
  key: string;
}

async function signPutComplete(
  blob: Blob,
  filename: string,
  kind: string,
): Promise<UploadedImage> {
  let sign;
  try {
    sign = await adminApi.signMedia({
      filename,
      content_type: blob.type || 'application/octet-stream',
      kind,
    });
  } catch (err) {
    if (err instanceof ApiError && err.status === 503) {
      throw new Error(S3_NOT_CONFIGURED_MSG);
    }
    throw err;
  }
  let put: Response;
  try {
    put = await fetch(sign.upload_url, {
      method: 'PUT',
      headers: { 'Content-Type': blob.type || 'application/octet-stream' },
      body: blob,
    });
  } catch (err) {
    throw new Error(`上传到对象存储失败：${err instanceof Error ? err.message : String(err)}`);
  }
  if (!put.ok) {
    throw new Error(`上传到对象存储失败（HTTP ${put.status}）`);
  }
  await adminApi.completeMedia({
    key: sign.key,
    url: sign.public_url,
    kind,
    size: blob.size,
  });
  return { url: sign.public_url, key: sign.key };
}

/** 文章插图：单文件直传，kind='post'。 */
export function uploadPostImage(file: File): Promise<UploadedImage> {
  return signPutComplete(file, file.name, 'post');
}

/* ---------------- 相册照片：三档直传 ---------------- */

function loadBitmap(file: File): Promise<ImageBitmap> {
  // imageOrientation: 'from-image' 让浏览器按 EXIF 纠正方向，避免手机照片躺倒。
  return createImageBitmap(file, { imageOrientation: 'from-image' }).catch(
    () =>
      new Promise<ImageBitmap>((resolve, reject) => {
        const url = URL.createObjectURL(file);
        const img = new Image();
        img.onload = () => {
          createImageBitmap(img)
            .then((bmp) => {
              URL.revokeObjectURL(url);
              resolve(bmp);
            })
            .catch(reject);
        };
        img.onerror = () => {
          URL.revokeObjectURL(url);
          reject(new Error('图片解码失败'));
        };
        img.src = url;
      }),
  );
}

function drawScaled(bmp: ImageBitmap, maxEdge: number): HTMLCanvasElement {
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
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error('缩略图生成失败'))),
      outType,
      0.85,
    );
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
 * 连同原图共三份，分别 sign → PUT → complete，直传到 album/ 前缀。
 */
export async function uploadAlbumPhoto(
  albumId: number,
  file: File,
  onStep?: (step: string) => void,
): Promise<AlbumVariants> {
  onStep?.('正在生成缩略图…');
  const bmp = await loadBitmap(file);
  const ext = extFor(file.type);
  const base = `album/${albumId}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  let largeBlob: Blob;
  let thumbBlob: Blob;
  try {
    largeBlob = await canvasToBlob(drawScaled(bmp, 1600), file.type);
    thumbBlob = await canvasToBlob(drawScaled(bmp, 480), file.type);
  } finally {
    bmp.close();
  }

  onStep?.('正在上传原图…');
  const original = await signPutComplete(file, `${base}-orig.${ext}`, 'album');
  onStep?.('正在上传大图…');
  const large = await signPutComplete(largeBlob, `${base}-large.${ext}`, 'album');
  onStep?.('正在上传小图…');
  const thumb = await signPutComplete(thumbBlob, `${base}-thumb.${ext}`, 'album');
  return { original, large, thumb };
}
