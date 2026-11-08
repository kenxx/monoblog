// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../api/client';
import { S3_NOT_CONFIGURED_MSG, uploadAlbumPhoto, uploadPostImage } from './upload';

const mocks = vi.hoisted(() => ({ sign: vi.fn(), complete: vi.fn() }));
vi.mock('../api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../api/client')>();
  return { ...actual, adminApi: { ...actual.adminApi, signMedia: mocks.sign, completeMedia: mocks.complete } };
});

beforeEach(() => {
  mocks.sign
    .mockReset()
    .mockResolvedValue({ upload_url: 'https://s3/upload', key: 'key', public_url: 'https://cdn/image' });
  mocks.complete.mockReset().mockResolvedValue({ ok: true });
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true }));
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('相册图片上传', () => {
  it.each([
    ['/api/admin/media/local/image/local.png', '/uploads/image/local.png'],
    ['https://s3/upload', 'https://cdn/image'],
  ])('图片上传支持本地和 S3 地址并仅给同源请求带凭证：%s', async (uploadUrl, publicUrl) => {
    mocks.sign.mockResolvedValue({ upload_url: uploadUrl, key: 'image/key.png', public_url: publicUrl });
    const file = new File(['image'], 'photo.png', { type: 'image/png' });
    await expect(uploadPostImage(file)).resolves.toEqual({ url: publicUrl, key: 'image/key.png' });
    expect(fetch).toHaveBeenCalledWith(uploadUrl, {
      method: 'PUT',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'image/png' },
      body: file,
    });
    expect(mocks.complete).toHaveBeenCalledWith({
      key: 'image/key.png',
      url: publicUrl,
      kind: 'image',
      size: file.size,
    });
  });

  it('启用的 S3 配置失效时提示后台设置，不尝试上传或登记', async () => {
    mocks.sign.mockRejectedValue(new ApiError(503, 'storage unavailable'));
    await expect(uploadPostImage(new File(['image'], 'photo.png'))).rejects.toThrow(S3_NOT_CONFIGURED_MSG);
    expect(fetch).not.toHaveBeenCalled();
    expect(mocks.complete).not.toHaveBeenCalled();
  });

  it('本地 PUT 失败时提示文件上传失败并不登记文件', async () => {
    mocks.sign.mockResolvedValue({
      upload_url: '/api/admin/media/local/image/key.png',
      key: 'key',
      public_url: '/uploads/key.png',
    });
    vi.mocked(fetch).mockResolvedValue({ ok: false, status: 413 } as Response);
    await expect(uploadPostImage(new File(['image'], 'photo.png'))).rejects.toThrow('文件上传失败（HTTP 413）');
    expect(mocks.complete).not.toHaveBeenCalled();
  });

  it('不支持 createImageBitmap 的浏览器使用 Image，并保留原文件扩展名', async () => {
    vi.stubGlobal('createImageBitmap', undefined);
    vi.stubGlobal(
      'Image',
      class {
        width = 100;
        height = 50;
        onload: (() => void) | null = null;
        set src(_value: string) {
          queueMicrotask(() => this.onload?.());
        }
      },
    );
    const revoke = vi.fn();
    vi.stubGlobal('URL', { createObjectURL: () => 'blob:image', revokeObjectURL: revoke });
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
      drawImage: vi.fn(),
    } as unknown as CanvasRenderingContext2D);
    vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((callback, type) =>
      callback(new Blob(['image'], { type })),
    );
    await uploadAlbumPhoto('album', new File(['original'], 'photo.gif', { type: 'image/gif' }));
    expect(revoke).toHaveBeenCalledWith('blob:image');
    const filenames = mocks.sign.mock.calls.map((call) => call[0].filename as string);
    expect(filenames[0]).toMatch(/-orig\.gif$/);
    expect(filenames[1]).toMatch(/-large\.webp$/);
    expect(filenames[2]).toMatch(/-thumb\.webp$/);
    expect(mocks.sign.mock.calls.map((call) => call[0].content_type)).toEqual([
      'image/gif',
      'image/webp',
      'image/webp',
    ]);
    expect(mocks.complete).toHaveBeenCalledTimes(3);
    for (const [input] of mocks.sign.mock.calls) {
      expect(input.kind).toBe('image');
      expect(input.album_slug).toBe('album');
    }
    for (const [input] of mocks.complete.mock.calls) expect(input.kind).toBe('image');
  });

  it('浏览器把请求的WebP编码回退为PNG时，链接扩展和MIME仍匹配实际文件', async () => {
    vi.stubGlobal('createImageBitmap', vi.fn().mockResolvedValue({ width: 64, height: 64, close: vi.fn() }));
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
      drawImage: vi.fn(),
    } as unknown as CanvasRenderingContext2D);
    vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((callback) =>
      callback(new Blob(['png'], { type: 'image/png' })),
    );
    await uploadAlbumPhoto('album', new File(['original'], 'transparent.ico', { type: 'image/vnd.microsoft.icon' }));
    expect(mocks.sign.mock.calls.slice(1).map((call) => call[0].content_type)).toEqual(['image/png', 'image/png']);
    expect(mocks.sign.mock.calls[1]![0].filename).toMatch(/-large\.png$/);
    expect(mocks.sign.mock.calls[2]![0].filename).toMatch(/-thumb\.png$/);
  });

  it('缩略图生成失败仍释放 ImageBitmap', async () => {
    const close = vi.fn();
    vi.stubGlobal('createImageBitmap', vi.fn().mockResolvedValue({ width: 100, height: 50, close }));
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    await expect(uploadAlbumPhoto('album', new File([''], 'photo.png', { type: 'image/png' }))).rejects.toThrow(
      'Canvas 不可用',
    );
    expect(close).toHaveBeenCalledTimes(1);
    expect(mocks.sign).not.toHaveBeenCalled();
  });
});
