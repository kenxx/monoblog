// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { pixelHistogram } from './histogram';
import { photoExifFields, readPhotoMetadata } from './metadata';

afterEach(() => vi.unstubAllGlobals());

describe('照片信息', () => {
  it('直方图读取真实 RGB 与亮度，略过完全透明像素', () => {
    const [red, green, blue, luma] = pixelHistogram(
      new Uint8ClampedArray([255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 200, 200, 200, 0, 255, 255, 255, 255]),
    );
    expect([red[0], red[63], green[0], green[63], blue[0], blue[63]]).toEqual([2, 2, 2, 2, 2, 2]);
    expect([luma[13], luma[45], luma[4], luma[63]]).toEqual([1, 1, 1, 1]);
    expect(luma.reduce((a, b) => a + b)).toBe(4);
  });

  it('显示正确的曝光参数，不显示经纬度、相机序列号或作者字段', () => {
    const data = photoExifFields({
      Make: 'Acme',
      Model: 'Acme Pro',
      LensModel: '24-70',
      ExposureTime: 1 / 250,
      FNumber: 5.6,
      ISO: 200,
      FocalLength: 35,
      ExposureBiasValue: -0.3,
      DateTimeOriginal: '2026:11:03 14:26:33',
      Flash: 0,
      GPSLatitude: 55.5,
      SerialNumber: 'secret',
      Artist: 'Someone',
    });
    const fields = Object.fromEntries(data);
    expect(fields['光圈']).toBe('f/5.6');
    expect(fields['快门']).toBe('1/250 秒');
    expect(fields['ISO']).toBe('200');
    expect(fields['焦距']).toBe('35 mm');
    expect(fields['相机']).toBe('Acme Pro');
    expect(fields['原始拍摄时间']).toBe('2026-11-03 14:26:33');
    expect(fields['闪光灯']).toBe('未闪光');
    expect(data.flat().join(' ')).not.toMatch(/55\.5|secret|Someone/);
    expect(photoExifFields({ FocalLength: -1, ISO: Number.NaN })).toEqual([]);
  });

  it('从实际 JPEG 头部取得拍摄参数', async () => {
    // 40×20 合成图片，EXIF 样例明确登记快门、光圈、相机及镜头。
    const jpeg = Uint8Array.from(
      Buffer.from(
        '/9j/4AAQSkZJRgABAQAAAQABAAD/4QDsRXhpZgAATU0AKgAAAAgAAwEPAAIAAAAMAAAAMgEQAAIAAAAIAAAAPodpAAQAAAABAAAARgAAAABEZW1vIENhbWVyYQBEZW1vIDM1AAAIgpoABQAAAAEAAACsgp0ABQAAAAEAAAC0iCcAAwAAAAEAyAAAkAMAAgAAABQAAAC8kgoABQAAAAEAAADQoAIAAwAAAAEGGAAAoAMAAwAAAAEC0AAApDQAAgAAAAsAAADYAAAAAAAAAAEAAAFAAAAABAAAAAEyMDI2OjExOjE4IDA3OjI1OjAwAAAAACMAAAABMzVtbSBmLzEuOAAA/9sAQwAIBgYHBgUIBwcHCQkICgwUDQwLCwwZEhMPFB0aHx4dGhwcICQuJyAiLCMcHCg3KSwwMTQ0NB8nOT04MjwuMzQy/9sAQwEJCQkMCwwYDQ0YMiEcITIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIy/8AAEQgAFAAoAwEiAAIRAQMRAf/EAB8AAAEFAQEBAQEBAAAAAAAAAAABAgMEBQYHCAkKC//EALUQAAIBAwMCBAMFBQQEAAABfQECAwAEEQUSITFBBhNRYQcicRQygZGhCCNCscEVUtHwJDNicoIJChYXGBkaJSYnKCkqNDU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6g4SFhoeIiYqSk5SVlpeYmZqio6Slpqeoqaqys7S1tre4ubrCw8TFxsfIycrS09TV1tfY2drh4uPk5ebn6Onq8fLz9PX29/j5+v/EAB8BAAMBAQEBAQEBAQEAAAAAAAABAgMEBQYHCAkKC//EALURAAIBAgQEAwQHBQQEAAECdwABAgMRBAUhMQYSQVEHYXETIjKBCBRCkaGxwQkjM1LwFWJy0QoWJDThJfEXGBkaJicoKSo1Njc4OTpDREVGR0hJSlNUVVZXWFlaY2RlZmdoaWpzdHV2d3h5eoKDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uLj5OXm5+jp6vLz9PX29/j5+v/aAAwDAQACEQMRAD8A46iiivUPOCiiigAooooAKKKKACiiigAooooA/9k=',
        'base64',
      ),
    );
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(jpeg, { headers: { 'Content-Length': String(jpeg.length) } })),
    );
    const result = await readPhotoMetadata('/tagged.jpg', new AbortController().signal);
    expect(Object.fromEntries(result.fields)).toMatchObject({
      快门: '1/320 秒',
      光圈: 'f/4',
      相机: 'Demo Camera Demo 35',
      镜头: '35mm f/1.8',
    });
  });

  it('只请求有限前缀；不开启凭证、不读取非 HTTP 资源', async () => {
    const fetcher = vi.fn(
      async () =>
        new Response(new Uint8Array([0, 0]), {
          status: 206,
          headers: { 'Content-Range': 'bytes 0-1/1024' },
        }),
    );
    vi.stubGlobal('fetch', fetcher);
    const signal = new AbortController().signal;
    expect(await readPhotoMetadata('/sample.jpg', signal)).toEqual({ fields: [], bytes: 1024, readable: true });
    expect(fetcher.mock.calls[0]).toEqual([
      new URL('/sample.jpg', document.baseURI),
      { signal, headers: { Range: 'bytes=0-524287' }, credentials: 'omit', referrerPolicy: 'no-referrer' },
    ]);
    await readPhotoMetadata('data:image/png;base64,foo', signal);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('对忽略 Range 的大响应只读固定前缀，并取消剩余字节', async () => {
    const limit = 512 * 1024;
    const cancel = vi.fn();
    const pull = vi.fn((controller: ReadableStreamDefaultController<Uint8Array>) =>
      controller.enqueue(new Uint8Array(limit + 10)),
    );
    const body = new ReadableStream({ pull, cancel }, { highWaterMark: 0 });
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(body, { headers: { 'Content-Length': String(20 * limit) } })),
    );
    expect(await readPhotoMetadata('/huge.jpg', new AbortController().signal)).toEqual({
      fields: [],
      bytes: 20 * limit,
      readable: true,
    });
    expect(pull).toHaveBeenCalledTimes(1);
    expect(cancel).toHaveBeenCalledTimes(1);
  });

  it('传播取消，不启动已被取消的请求', async () => {
    const controller = new AbortController();
    const fetcher = vi.fn(async () => new Response(new Uint8Array([0xff, 0xd8])));
    vi.stubGlobal('fetch', fetcher);
    controller.abort();
    await expect(readPhotoMetadata('/aborted.jpg', controller.signal)).rejects.toHaveProperty('name', 'AbortError');
    expect(fetcher).not.toHaveBeenCalled();
  });
});
