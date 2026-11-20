import { normalizePhotoLocation } from './location';
import locations from './public-locations.json';

export function publicPhotoLocation(albumSlug: string, photoId: number) {
  const key = `${albumSlug}/${photoId}`;
  return Object.hasOwn(locations, key) ? normalizePhotoLocation((locations as Record<string, unknown>)[key]) : null;
}
