import { describe, expect, it } from 'vitest';
import { photoDate, photoTimestamp } from './photo-date';

describe('相册照片日期', () => {
  it('优先显示和排序已有拍摄时间，不以较晚的创建时间取代', () => {
    const photo = { taken_at: '2024-04-06T12:30:00+08:00', created_at: '2026-10-04T12:00:00Z' };
    expect(photoTimestamp(photo)).toBe(Date.parse(photo.taken_at));
    expect(photoDate(photo)).toMatchObject({
      label: '拍摄时间',
      dateTime: '2024-04-06T04:30:00.000Z',
      timestamp: Date.parse(photo.taken_at),
    });
    expect(photoDate(photo).text).not.toContain('2026');
  });

  it.each([null, '', '   ', '不是日期'])('拍摄时间为 %s 时回退已有创建时间', (taken_at) => {
    const photo = { taken_at, created_at: '2026-10-04T06:18:00Z' };
    expect(photoTimestamp(photo)).toBe(Date.parse(photo.created_at));
    expect(photoDate(photo)).toMatchObject({ label: '创建时间', dateTime: '2026-10-04T06:18:00.000Z' });
  });

  it('没有有效日期时使用明确提示和排序回退值', () => {
    const photo = { taken_at: 'invalid', created_at: '' };
    expect(photoTimestamp(photo)).toBe(0);
    expect(photoDate(photo)).toEqual({ timestamp: 0, dateTime: null, text: '时间未知', label: '' });
  });

  it.each([
    '2025-02-29T12:30:00Z',
    '2026-02-30T12:30:00Z',
    '2026-04-31T00:00:00Z',
    '2026-01-01T24:00:00Z',
    '2026-13-01',
    '2026-01-00',
    'October 1, 2026',
  ])('拍摄日期 %s 无效时回退创建日期，不使用 Date.parse 自动归一化结果', (taken_at) => {
    const photo = { taken_at, created_at: '2026-10-04T06:18:00Z' };
    expect(photoDate(photo)).toMatchObject({ label: '创建时间', dateTime: '2026-10-04T06:18:00.000Z' });
    expect(photoTimestamp(photo)).toBe(Date.parse(photo.created_at));
  });

  it('接受真正的闰日和带偏移的时间，两者均无效时显示时间未知', () => {
    expect(photoDate({ taken_at: '2024-02-29T12:30:00+08:00', created_at: '' })).toMatchObject({
      label: '拍摄时间',
      dateTime: '2024-02-29T04:30:00.000Z',
    });
    expect(photoDate({ taken_at: '1900-02-29', created_at: '2026-02-30' }).text).toBe('时间未知');
    expect(photoDate({ taken_at: '2000-02-29', created_at: '' }).label).toBe('拍摄时间');
  });
});
