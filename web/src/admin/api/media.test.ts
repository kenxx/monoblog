import { afterEach, describe, expect, it, vi } from 'vitest';
import { prepareAlbumMedia } from './media';
import { ApiError, request, setUnauthorizedHandler } from './request';

afterEach(() => {
  vi.unstubAllGlobals();
  setUnauthorizedHandler(null);
});
function preparedResponse(video = true): Response {
  const parts = new FormData();
  parts.set('metadata', JSON.stringify({ duration_ms: 2975 }));
  parts.set('large', new Blob(['large'], { type: 'image/webp' }), 'large.webp');
  parts.set('thumb', new Blob(['thumb'], { type: 'image/webp' }), 'thumb.webp');
  if (video) parts.set('video', new Blob(['video'], { type: 'video/mp4' }), 'video.mp4');
  return new Response(parts);
}
describe('二进制媒体预处理API', () => {
  it('传原始二进制和管理员Cookie，直接读取multipart，不转base64', async () => {
    const body = new File(['MOV'], 'live.mov');
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(preparedResponse()));
    const result = await prepareAlbumMedia(body, 'video');
    expect(fetch).toHaveBeenCalledWith(
      '/api/admin/media/prepare/video',
      expect.objectContaining({
        method: 'POST',
        credentials: 'include',
        body,
        headers: { 'Content-Type': 'application/octet-stream' },
      }),
    );
    expect(result.large.type).toBe('image/webp');
    expect(result.video?.type).toBe('video/mp4');
    expect(result.durationMs).toBe(2975);
  });
  it('认证失效沿用统一401回调，缺工具/格式错误沿用服务端原因', async () => {
    const unauthorized = vi.fn();
    setUnauthorizedHandler(unauthorized);
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce(new Response('{"error":"expired"}', { status: 401 }))
        .mockResolvedValueOnce(new Response('{"error":"缺少FFmpeg"}', { status: 503 })),
    );
    await expect(prepareAlbumMedia(new Blob(['MOV']), 'video')).rejects.toMatchObject({
      status: 401,
      message: 'expired',
    });
    expect(unauthorized).toHaveBeenCalledOnce();
    await expect(prepareAlbumMedia(new Blob(['MOV']), 'video')).rejects.toThrow('缺少FFmpeg');
  });
  it('缺少播放文件不能继续登记视频', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(preparedResponse(false)));
    await expect(prepareAlbumMedia(new Blob(['MOV']), 'video')).rejects.toThrow('video');
  });
  it('普通JSON接口仍保留204、纯文本HTTP错误及网络错误语义', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce(new Response(null, { status: 204 }))
        .mockResolvedValueOnce(new Response('bad format', { status: 422 }))
        .mockRejectedValueOnce(new Error('offline')),
    );
    await expect(request('/admin/photo')).resolves.toBeUndefined();
    await expect(request('/admin/photo')).rejects.toMatchObject({ status: 422, message: 'bad format' });
    await expect(request('/admin/photo')).rejects.toBeInstanceOf(ApiError);
  });
});
