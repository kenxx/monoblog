export interface PublicPhotoLocation {
  name: string;
  lat: number;
  lon: number;
}

export function normalizePhotoLocation(input: unknown): PublicPhotoLocation | null {
  if (!input || typeof input !== 'object') return null;
  const { name, lat, lon } = input as Partial<PublicPhotoLocation>;
  if (
    typeof name !== 'string' ||
    !name.trim() ||
    typeof lat !== 'number' ||
    !Number.isFinite(lat) ||
    Math.abs(lat) > 90 ||
    typeof lon !== 'number' ||
    !Number.isFinite(lon) ||
    Math.abs(lon) > 180
  )
    return null;
  return { name: name.trim().slice(0, 80), lat: Number(lat.toFixed(2)), lon: Number(lon.toFixed(2)) };
}

export function mapLink(location: PublicPhotoLocation) {
  const { lat, lon } = location;
  return `https://www.openstreetmap.org/?mlat=${lat.toFixed(2)}&mlon=${lon.toFixed(2)}#map=11/${lat.toFixed(2)}/${lon.toFixed(2)}`;
}

export function readPublicLocation(raw?: string): PublicPhotoLocation | null {
  if (!raw) return null;
  try {
    return normalizePhotoLocation(JSON.parse(raw));
  } catch {
    return null;
  }
}
