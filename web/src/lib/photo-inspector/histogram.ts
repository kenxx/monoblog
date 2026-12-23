export const BIN_COUNT = 64;
export type Histogram = [Uint32Array, Uint32Array, Uint32Array, Uint32Array];

export function pixelHistogram(pixels: Uint8ClampedArray): Histogram {
  const result: Histogram = Array.from({ length: 4 }, () => new Uint32Array(BIN_COUNT)) as Histogram;
  for (let i = 0; i + 3 < pixels.length; i += 4) {
    if (pixels[i + 3] === 0) continue;
    const r = pixels[i],
      g = pixels[i + 1],
      b = pixels[i + 2];
    result[0][r >> 2]++;
    result[1][g >> 2]++;
    result[2][b >> 2]++;
    result[3][Math.floor((r * 0.2126 + g * 0.7152 + b * 0.0722) / 4)]++;
  }
  return result;
}

function canvasHistogram(image: HTMLImageElement): Histogram | null {
  if (!image.naturalWidth || !image.naturalHeight) return null;
  const scale = Math.min(1, 256 / Math.max(image.naturalWidth, image.naturalHeight));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
  canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
  const histogram = pixelHistogram(ctx.getImageData(0, 0, canvas.width, canvas.height).data);
  return histogram[3].some(Boolean) ? histogram : null;
}

export async function imageHistogram(image: HTMLImageElement): Promise<Histogram | null> {
  try {
    await image.decode();
    return canvasHistogram(image);
  } catch {
    const url = new URL(image.currentSrc || image.src, document.baseURI);
    if (!['http:', 'https:'].includes(url.protocol) || url.origin === location.origin) return null;
    // An ordinary remote img can display without CORS. Retry anonymously for pixel access only.
    const readable = new Image();
    readable.crossOrigin = 'anonymous';
    readable.referrerPolicy = 'no-referrer';
    readable.src = url.href;
    try {
      await readable.decode();
      return canvasHistogram(readable);
    } catch {
      return null;
    }
  }
}

export function drawHistogram(canvas: HTMLCanvasElement, histogram: Histogram, mode: 'rgb' | 'luma') {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const w = canvas.width,
    h = canvas.height;
  ctx.clearRect(0, 0, w, h);
  const style = getComputedStyle(canvas);
  ctx.strokeStyle = style.getPropertyValue('--reader-line').trim() || '#748696';
  for (const fraction of [0.25, 0.5, 0.75]) {
    ctx.beginPath();
    ctx.moveTo(w * fraction, 0);
    ctx.lineTo(w * fraction, h);
    ctx.stroke();
  }
  const indexes = mode === 'rgb' ? [0, 1, 2] : [3];
  const peak = Math.max(1, ...indexes.flatMap((i) => Array.from(histogram[i])));
  const fallbacks = ['166 38 54', '21 112 72', '43 84 161', '42 61 66'];
  const colors = ['red', 'green', 'blue', 'luma'].map(
    (channel, i) => style.getPropertyValue('--reader-chart-' + channel).trim() || fallbacks[i],
  );
  for (const i of indexes) {
    ctx.beginPath();
    ctx.moveTo(0, h);
    for (let x = 0; x < BIN_COUNT; x++) {
      ctx.lineTo((x * w) / (BIN_COUNT - 1), h - (histogram[i][x] / peak) * (h - 4));
    }
    ctx.lineTo(w, h);
    ctx.closePath();
    ctx.fillStyle = `rgb(${colors[i]} / 32%)`;
    ctx.strokeStyle = `rgb(${colors[i]})`;
    ctx.fill();
    ctx.stroke();
  }
}
