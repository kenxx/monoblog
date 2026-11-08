import { requestResponse } from './request';

export interface PreparedAlbumMedia {
  large: Blob;
  thumb: Blob;
  video?: Blob;
  durationMs?: number;
}

/** 转换返回二进制派生文件，不把视频膨胀成 JSON/base64。 */
export async function prepareAlbumMedia(file: Blob, kind: 'image' | 'video'): Promise<PreparedAlbumMedia> {
  const response = await requestResponse(`/admin/media/prepare/${kind}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/octet-stream' },
    body: file,
    signal: AbortSignal.timeout(180_000),
  });
  const parts = await response.formData();
  const asset = (name: string, type: string): Blob => {
    const entry = parts.get(name);
    if (!entry || typeof entry === 'string' || entry.type !== type || entry.size === 0) {
      throw new Error(`媒体预处理响应缺少有效 ${name} 文件`);
    }
    return entry;
  };
  const metadata = parts.get('metadata');
  if (typeof metadata !== 'string') throw new Error('媒体预处理响应缺少元信息');
  const data = JSON.parse(metadata) as { duration_ms?: unknown };
  const duration = data.duration_ms;
  if (duration !== undefined && (!Number.isSafeInteger(duration) || (duration as number) < 0)) {
    throw new Error('媒体预处理响应的时长无效');
  }
  return {
    large: asset('large', 'image/webp'),
    thumb: asset('thumb', 'image/webp'),
    ...(kind === 'video' ? { video: asset('video', 'video/mp4') } : {}),
    ...(duration !== undefined ? { durationMs: duration as number } : {}),
  };
}
