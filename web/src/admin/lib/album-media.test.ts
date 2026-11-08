import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { planAlbumUploads, uploadAlbumMedia } from './album-media';

const mocks = vi.hoisted(() => ({ prepare: vi.fn(), upload: vi.fn(), image: vi.fn() }));
vi.mock('../api/client', () => ({ adminApi: { prepareAlbumMedia: mocks.prepare } }));
vi.mock('./upload', () => ({ signPutComplete: mocks.upload, uploadAlbumPhoto: mocks.image }));
const preview = {
  large: new Blob(['large'], { type: 'image/webp' }),
  thumb: new Blob(['thumb'], { type: 'image/webp' }),
  video: new Blob(['video'], { type: 'video/mp4' }),
  durationMs: 2975,
};
const originalVariants = {
  original: { key: 'orig', url: '/orig.gif' },
  large: { key: 'large', url: '/large.jpg' },
  thumb: { key: 'thumb', url: '/thumb.jpg' },
};
function file(name: string, type = '') {
  return new File(['real-format-fixture'], name, { type });
}
function chunk(type: string, payload: Uint8Array, png: boolean): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(8 + payload.length + (png ? 4 : payload.length % 2));
  const view = new DataView(bytes.buffer);
  view.setUint32(png ? 0 : 4, payload.length, !png);
  bytes.set(new TextEncoder().encode(type), png ? 4 : 0);
  bytes.set(payload, 8);
  return bytes;
}
function animated(name: string, png: boolean): File {
  const prefix = png ? new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]) : new TextEncoder().encode('RIFF0000WEBP');
  return new File(
    [
      prefix,
      chunk(png ? 'tEXt' : 'ICCP', new Uint8Array(70_000), png),
      chunk(png ? 'acTL' : 'ANIM', new Uint8Array(png ? 8 : 6), png),
    ],
    name,
  );
}
beforeEach(() => {
  mocks.prepare.mockReset().mockResolvedValue(preview);
  mocks.image.mockReset().mockResolvedValue(structuredClone(originalVariants));
  mocks.upload.mockReset().mockImplementation(async (_blob, name: string) => ({
    key: `album/test/${name}`,
    url: `/uploads/album/test/${name}`,
  }));
});
afterEach(() => vi.restoreAllMocks());

describe('相册文件分组', () => {
  it.each(['jpg', 'JPEG', 'png', 'apng', 'webp', 'gif', 'avif', 'bmp', 'ico', 'HEIC', 'heif', 'tiff', 'tif'])(
    '空MIME也能识别%s照片，原文件未被修改',
    (format) => {
      const photo = file(`test.${format}`);
      expect(planAlbumUploads([photo])).toEqual([{ kind: 'image', name: photo.name, file: photo }]);
      expect(photo.type).toBe('');
    },
  );
  it('MOV在照片之前也正确合并同名HEIC，孤立MOV/MP4/WebM作为独立视频', () => {
    const motion = file('IMG_1887.MOV'),
      still = file('img_1887.heic');
    const videos = [file('alone.mov'), file('clip.mp4'), file('browser.webm')];
    const items = planAlbumUploads([motion, ...videos, still]);
    expect(items.map((item) => item.kind)).toEqual(['video', 'video', 'video', 'live_photo']);
    expect(items[3]).toMatchObject({ file: still, motion });
  });
  it('有同名JPG与HEIC争用同一MOV时明确失败，不随意挑一个', () => {
    expect(() => planAlbumUploads([file('photo.jpg'), file('photo.heic'), file('photo.mov')])).toThrow('无法确定');
    expect(() => planAlbumUploads([file('PHOTO.JPG'), file('photo.jpg')])).toThrow('文件名重复');
  });
  it('未知格式、零字节和超限文件整批失败，输入没有被静默过滤', () => {
    expect(() => planAlbumUploads([file('photo.jpg'), file('document.pdf')])).toThrow('document.pdf');
    expect(() => planAlbumUploads([new File([], 'empty.png')])).toThrow('空文件');
    const oversized = file('huge.mp4');
    Object.defineProperty(oversized, 'size', { value: 50 * 1024 * 1024 + 1 });
    expect(() => planAlbumUploads([oversized])).toThrow('50 MB');
  });
});

describe('相册媒体上传保留原件与播放派生件', () => {
  it('JPEG仍使用原有本地或S3直传流程，不增加服务器转换', async () => {
    const photo = file('phone.jpg', 'image/jpeg');
    const result = await uploadAlbumMedia('travel', planAlbumUploads([photo])[0]!);
    expect(result).toEqual({ ...originalVariants, mediaType: 'image' });
    expect(mocks.image).toHaveBeenCalledWith('travel', photo, undefined);
    expect(mocks.prepare).not.toHaveBeenCalled();
  });
  it('GIF预览使用保留的动画原件，小图仍是静态缩略图', async () => {
    const result = await uploadAlbumMedia('travel', planAlbumUploads([file('motion.gif')])[0]!);
    expect(result.large).toEqual(result.original);
    expect(result.thumb).toEqual(originalVariants.thumb);
  });
  it.each([
    ['late.apng', true],
    ['late.webp', false],
  ] as const)('%s在大元数据块之后仍识别动画，服务端解码回退也保留动态原件', async (name, png) => {
    const photo = animated(name, png);
    const item = planAlbumUploads([photo])[0]!;
    const result = await uploadAlbumMedia('travel', item);
    expect(result.large).toEqual(result.original);
    expect(mocks.image.mock.calls[0]![1].type).toBe(png ? 'image/png' : 'image/webp');
    mocks.image.mockRejectedValueOnce(new Error('图片解码失败'));
    const fallback = await uploadAlbumMedia('travel', item);
    expect(fallback.large).toEqual(fallback.original);
    expect(fallback.thumb.url).toMatch(/-thumb\.webp$/);
  });
  it('普通PNG文本包含acTL不会误判成动图', async () => {
    const photo = new File(
      [
        new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]),
        chunk('tEXt', new TextEncoder().encode('note\0acTL'), true),
        chunk('IDAT', new Uint8Array(2), true),
      ],
      'ordinary.png',
    );
    const result = await uploadAlbumMedia('travel', planAlbumUploads([photo])[0]!);
    expect(result.large).toEqual(originalVariants.large);
  });
  it('HEIC先转换，原文件扩展/MIME仍保留，大小图为WebP', async () => {
    const heic = file('phone.HEIC');
    const result = await uploadAlbumMedia('travel', planAlbumUploads([heic])[0]!);
    expect(mocks.prepare).toHaveBeenCalledWith(heic, 'image');
    expect(result.original.url).toMatch(/-orig\.heic$/);
    expect(mocks.upload.mock.calls[0]![0].type).toBe('image/heic');
    expect(result.large.url).toMatch(/-large\.webp$/);
    expect(result.thumb.url).toMatch(/-thumb\.webp$/);
  });
  it('HEVC MOV保留原视频，再存浏览器可播的MP4、封面与缩略图', async () => {
    const mov = file('phone.mov', 'video/quicktime');
    const result = await uploadAlbumMedia('travel', planAlbumUploads([mov])[0]!);
    expect(result.mediaType).toBe('video');
    expect(result.durationMs).toBe(2975);
    expect(result.original.url).toMatch(/-orig\.mov$/);
    expect(result.video?.url).toMatch(/-play\.mp4$/);
    expect(mocks.upload.mock.calls.slice(0, 2).map((call) => call[3])).toEqual(['file', 'file']);
    expect(mocks.upload.mock.calls.slice(2).map((call) => call[0].type)).toEqual(['image/webp', 'image/webp']);
  });
  it('LivePhoto只生成一个媒体结果，并保存HEIC与MOV两个原件', async () => {
    const still = file('live.heic'),
      motion = file('live.mov');
    const result = await uploadAlbumMedia('travel', planAlbumUploads([still, motion])[0]!);
    expect(mocks.prepare.mock.calls.map((call) => call[1])).toEqual(['video', 'image']);
    expect(result.mediaType).toBe('live_photo');
    expect(result.original.url).toMatch(/-orig\.heic$/);
    expect(result.motionOriginal?.url).toMatch(/-orig\.mov$/);
    expect(result.video?.url).toMatch(/-play\.mp4$/);
    expect(result.durationMs).toBe(2975);
  });
  it('转换失败前不保存原件；已开始直传的网络错误不重新转换/上传', async () => {
    mocks.prepare.mockRejectedValueOnce(new Error('视频超过120秒'));
    await expect(uploadAlbumMedia('test', planAlbumUploads([file('long.mp4')])[0]!)).rejects.toThrow('120秒');
    expect(mocks.upload).not.toHaveBeenCalled();
    mocks.image.mockRejectedValueOnce(new Error('文件上传失败（HTTP 503）'));
    await expect(uploadAlbumMedia('test', planAlbumUploads([file('photo.jpg')])[0]!)).rejects.toThrow('HTTP 503');
    expect(mocks.prepare).toHaveBeenCalledTimes(1);
    expect(mocks.image).toHaveBeenCalledTimes(1);
  });
});
