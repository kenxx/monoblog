export type PhotoField = [label: string, value: string];
const prefixLimit = 512 * 1024;
const tags = [
  'Make',
  'Model',
  'LensMake',
  'LensModel',
  'DateTimeOriginal',
  'ExposureTime',
  'FNumber',
  'ISO',
  'FocalLength',
  'FocalLengthIn35mmFormat',
  'ExposureBiasValue',
  'ExposureProgram',
  'MeteringMode',
  'WhiteBalance',
  'Flash',
  'ColorSpace',
  'ExifImageWidth',
  'ExifImageHeight',
];
const programs: Record<number, string> = {
  1: '手动',
  2: '程序自动',
  3: '光圈优先',
  4: '快门优先',
  5: '创意',
  6: '运动',
  7: '人像',
  8: '风景',
};
const metering: Record<number, string> = {
  1: '平均',
  2: '中央重点平均',
  3: '点测光',
  4: '多点测光',
  5: '矩阵',
  6: '局部',
};
const color: Record<number, string> = { 1: 'sRGB', 2: 'Adobe RGB' };

function clean(data: unknown): string {
  if (typeof data !== 'string') return '';
  return Array.from(data)
    .filter((char) => char.charCodeAt(0) >= 0x20)
    .join('')
    .trim()
    .slice(0, 120);
}
function number(data: unknown): number | null {
  return typeof data === 'number' && Number.isFinite(data) ? data : null;
}
function decimal(data: number) {
  return String(Math.round(data * 100) / 100);
}
function positive(data: number | null, format: (n: number) => string) {
  return data != null && data > 0 ? format(data) : '';
}
function brandModel(make: string, model: string) {
  return !make || model.toLowerCase().startsWith(make.toLowerCase()) ? model : [make, model].filter(Boolean).join(' ');
}

export function photoExifFields(data: Record<string, unknown> = {}): PhotoField[] {
  const n = (tag: string) => number(data[tag]);
  const width = n('ExifImageWidth'),
    height = n('ExifImageHeight');
  const dateValue = clean(data.DateTimeOriginal);
  const date = dateValue.replace(/^(\d{4}):(\d{2}):(\d{2})/, '$1-$2-$3');
  const iso = Array.isArray(data.ISO) ? number(data.ISO[0]) : n('ISO');
  const flash = n('Flash'),
    bias = n('ExposureBiasValue');
  const values: PhotoField[] = [
    ['光圈', positive(n('FNumber'), (x) => 'f/' + decimal(x))],
    ['快门', positive(n('ExposureTime'), (x) => (x < 1 ? `1/${Math.round(1 / x)} 秒` : decimal(x) + ' 秒'))],
    ['ISO', positive(iso, decimal)],
    ['焦距', positive(n('FocalLength'), (x) => decimal(x) + ' mm')],
    ['35mm 等效', positive(n('FocalLengthIn35mmFormat'), (x) => decimal(x) + ' mm')],
    ['相机', brandModel(clean(data.Make), clean(data.Model))],
    ['镜头', brandModel(clean(data.LensMake), clean(data.LensModel))],
    ['原始拍摄时间', /^\d{4}-\d{2}-\d{2}/.test(date) ? date : ''],
    ['原图尺寸', width && height && width > 0 && height > 0 ? `${width} × ${height} px` : ''],
    ['曝光补偿', bias == null ? '' : (bias > 0 ? '+' : '') + decimal(bias) + ' EV'],
    ['曝光模式', programs[n('ExposureProgram') ?? 0] || ''],
    ['测光', metering[n('MeteringMode') ?? 0] || ''],
    ['白平衡', n('WhiteBalance') === 0 ? '自动' : n('WhiteBalance') === 1 ? '手动' : ''],
    ['闪光灯', flash == null || flash < 0 ? '' : flash & 1 ? '已闪光' : '未闪光'],
    ['色彩空间', color[n('ColorSpace') ?? 0] || ''],
  ];
  return values.filter(([, value]) => value !== '');
}

export interface PhotoMetadata {
  fields: PhotoField[];
  bytes?: number;
  readable: boolean;
}

export async function readPhotoMetadata(source: string, signal: AbortSignal): Promise<PhotoMetadata> {
  signal.throwIfAborted();
  const target = new URL(source, document.baseURI);
  if (!['http:', 'https:'].includes(target.protocol)) return { fields: [], readable: false };
  const response = await fetch(target, {
    signal,
    headers: { Range: `bytes=0-${prefixLimit - 1}` },
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
  });
  if (!response.ok || !response.body) return { fields: [], readable: false };
  const total =
    response.status === 206
      ? response.headers.get('Content-Range')?.match(/\/(\d+)$/)?.[1]
      : response.headers.get('Content-Length');
  const reader = response.body.getReader();
  const buffer = new Uint8Array(prefixLimit);
  let length = 0;
  try {
    while (length < buffer.length) {
      const result = await reader.read();
      if (result.done) break;
      const part = result.value.subarray(0, buffer.length - length);
      buffer.set(part, length);
      length += part.length;
    }
  } finally {
    void reader.cancel().catch(() => {});
  }
  signal.throwIfAborted();
  let fields: PhotoField[] = [];
  try {
    // Parse only an allowlist. Never read or surface GPS, maker notes or personal credits.
    const { default: exifr } = await import('exifr');
    const raw = await exifr.parse(buffer.subarray(0, length), {
      pick: tags,
      gps: false,
      xmp: false,
      iptc: false,
      icc: false,
      ifd1: false,
      translateValues: false,
      reviveValues: false,
    });
    fields = photoExifFields(raw || undefined);
  } catch {
    // Unsupported format, no EXIF, or a tag outside the bounded prefix.
  }
  signal.throwIfAborted();
  const bytes = Number(total);
  return { fields, bytes: Number.isSafeInteger(bytes) && bytes > 0 ? bytes : undefined, readable: true };
}

export function readablePhotoSize(bytes: number): string {
  return bytes >= 1024 ** 2 ? decimal(bytes / 1024 ** 2) + ' MB' : decimal(bytes / 1024) + ' KB';
}
