// Natural Earth 1:50m land vectors, public domain. Coordinates simplified and rounded.
import packedLand from './land.json';
import type { PublicPhotoLocation } from './location';

const width = 360;
const height = 136;
const ns = 'http://www.w3.org/2000/svg';

function unpackLand() {
  const packed = atob(packedLand);
  let pos = 0;
  const read = () => {
    let n = 0;
    let shift = 0;
    let next: number;
    do {
      next = packed.charCodeAt(pos++);
      n += (next & 127) << shift;
      shift += 7;
    } while (next >= 128);
    return n;
  };
  const delta = () => {
    const n = read();
    return n % 2 ? -(n + 1) / 2 : n / 2;
  };
  return Array.from({ length: read() }, () =>
    Array.from({ length: read() }, () => {
      const points = new Float64Array(read() * 2);
      let x = 0;
      let y = 0;
      for (let i = 0; i < points.length; i += 2) {
        x += delta();
        y += delta();
        points[i] = x / 100;
        points[i + 1] = y / 100;
      }
      return points;
    }),
  );
}

const land = unpackLand();

type Point = [number, number];

/** Clip each ring a pixel outside the frame, so artificial edges never show. */
function clipRing(points: Point[]) {
  const edges: [0 | 1, number, number][] = [
    [0, -1, 1],
    [0, width + 1, -1],
    [1, -1, 1],
    [1, height + 1, -1],
  ];
  for (const [axis, limit, direction] of edges) {
    if (!points.length) break;
    const output: Point[] = [];
    let prev = points[points.length - 1];
    for (const point of points) {
      const inside = direction * (point[axis] - limit) >= 0;
      const prevInside = direction * (prev[axis] - limit) >= 0;
      if (inside !== prevInside) {
        const t = (limit - prev[axis]) / (point[axis] - prev[axis]);
        output.push([prev[0] + t * (point[0] - prev[0]), prev[1] + t * (point[1] - prev[1])]);
      }
      if (inside) output.push(point);
      prev = point;
    }
    points = output;
  }
  return points;
}

export function regionalLandPath({ lat, lon }: PublicPhotoLocation) {
  const longitudeScale = 45 * Math.max(0.22, Math.cos((lat * Math.PI) / 180));
  const xRadius = width / (2 * longitudeScale);
  const yRadius = height / 90;
  const paths: string[] = [];
  for (const rings of land) {
    const outer = rings[0];
    let minLon = 180;
    let maxLon = -180;
    let minLat = 90;
    let maxLat = -90;
    for (let i = 0; i < outer.length; i += 2) {
      minLon = Math.min(minLon, outer[i]);
      maxLon = Math.max(maxLon, outer[i]);
      minLat = Math.min(minLat, outer[i + 1]);
      maxLat = Math.max(maxLat, outer[i + 1]);
    }
    if (minLat > lat + yRadius || maxLat < lat - yRadius) continue;
    for (const offset of [-360, 0, 360]) {
      if (minLon + offset > lon + xRadius || maxLon + offset < lon - xRadius) continue;
      for (const ring of rings) {
        const points: Point[] = [];
        for (let i = 0; i < ring.length; i += 2) {
          const x = width / 2 + (ring[i] + offset - lon) * longitudeScale;
          const y = height / 2 - (ring[i + 1] - lat) * 45;
          points.push([x, y]);
        }
        const clipped = clipRing(points);
        if (clipped.length > 2) {
          paths.push(`M${clipped.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join('L')}Z`);
        }
      }
    }
  }
  return paths.join('');
}

export function drawLocationMap(container: Element, location: PublicPhotoLocation) {
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', `${location.name}附近的区域地图，圆点为公开的大致位置`);
  const outline = document.createElementNS(ns, 'path');
  outline.setAttribute('class', 'photo-map-land');
  outline.setAttribute('d', regionalLandPath(location));
  outline.setAttribute('fill-rule', 'evenodd');
  svg.append(outline);
  const marker = document.createElementNS(ns, 'circle');
  marker.setAttribute('class', 'photo-map-pin');
  marker.setAttribute('cx', '180');
  marker.setAttribute('cy', '68');
  marker.setAttribute('r', '5');
  svg.append(marker);
  container.replaceChildren(svg);
}
