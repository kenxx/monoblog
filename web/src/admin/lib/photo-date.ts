import type { PhotoDto } from '../api/client';

type PhotoDates = Pick<PhotoDto, 'taken_at' | 'created_at'>;
interface EffectiveDate {
  timestamp: number;
  label: '拍摄时间' | '创建时间';
}

/** Date.parse 会把 2 月 30 日滚动到 3 月，先验证原始日历与时钟字段。 */
function validTimestamp(value: string): number | null {
  const date = value.trim();
  const match =
    /^(\d{4})-(\d{2})-(\d{2})(?:[Tt ](\d{2}):(\d{2}):(\d{2})(?:\.\d+)?(?:[Zz]|([+-])(\d{2}):(\d{2}))?)?$/.exec(date);
  if (!match) return null;
  const year = Number(match[1]),
    month = Number(match[2]),
    day = Number(match[3]);
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1];
  if (
    !days ||
    day < 1 ||
    day > days ||
    Number(match[4] ?? 0) > 23 ||
    Number(match[5] ?? 0) > 59 ||
    Number(match[6] ?? 0) > 59 ||
    Number(match[8] ?? 0) > 23 ||
    Number(match[9] ?? 0) > 59
  )
    return null;
  const timestamp = Date.parse(date);
  return Number.isFinite(timestamp) ? timestamp : null;
}

function effectiveDate(photo: PhotoDates): EffectiveDate | null {
  for (const [value, label] of [
    [photo.taken_at, '拍摄时间'],
    [photo.created_at, '创建时间'],
  ] as const) {
    if (!value?.trim()) continue;
    const timestamp = validTimestamp(value);
    if (timestamp !== null) return { timestamp, label };
  }
  return null;
}

/** 排序沿用已有拍摄/创建记录，不把本地文件的修改时间当成拍摄时间。 */
export function photoTimestamp(photo: PhotoDates): number {
  return effectiveDate(photo)?.timestamp ?? 0;
}

export function photoDate(photo: PhotoDates): {
  timestamp: number;
  dateTime: string | null;
  text: string;
  label: '拍摄时间' | '创建时间' | '';
} {
  const effective = effectiveDate(photo);
  if (!effective) return { timestamp: 0, dateTime: null, text: '时间未知', label: '' };
  const date = new Date(effective.timestamp);
  return {
    ...effective,
    dateTime: date.toISOString(),
    text: date.toLocaleString('zh-CN', {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }),
  };
}
