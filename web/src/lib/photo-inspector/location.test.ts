import { describe, expect, it } from 'vitest';
import { mapLink, readPublicLocation } from './location';
import { regionalLandPath } from './location-map';
import { publicPhotoLocation } from './location-registry';

describe('public photo map', () => {
  it('only uses a deliberately authored, bounded approximation', () => {
    expect(publicPhotoLocation('unlisted', 42)).toBeNull();
    expect(readPublicLocation('{"name":" ","lat":46,"lon":7}')).toBeNull();
    expect(readPublicLocation('{"name":"Test","lat":91,"lon":7}')).toBeNull();
    expect(readPublicLocation('{"name":"Test","lat":46}')).toBeNull();
    expect(readPublicLocation('broken')).toBeNull();
    const value = readPublicLocation('{"name":"  Swiss Alps  ","lat":46.573881,"lon":7.945182,"gps":"ignored"}')!;
    expect(value).toEqual({ name: 'Swiss Alps', lat: 46.57, lon: 7.95 });
    expect(mapLink(value)).toContain('mlat=46.57&mlon=7.95');
  });

  it('draws real land in a coastal region and not in the mid-Pacific', () => {
    expect(regionalLandPath({ name: 'Lisbon', lat: 38.72, lon: -9.14 })).toMatch(/^M.+Z$/);
    expect(regionalLandPath({ name: 'Pacific', lat: 0, lon: -140 })).toBe('');
  });
});
