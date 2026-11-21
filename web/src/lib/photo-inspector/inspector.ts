import { drawHistogram, imageHistogram, type Histogram } from './histogram';
import { mapLink, readPublicLocation, type PublicPhotoLocation } from './location';
import { readPhotoMetadata, readablePhotoSize, type PhotoField } from './metadata';

export interface InspectorAsset {
  kind: string;
  full?: string;
  original?: string;
  taken?: string;
  durationMs?: number;
  location?: PublicPhotoLocation | null;
  element: HTMLImageElement | HTMLVideoElement;
}

function setFields(container: Element, data: PhotoField[]) {
  container.replaceChildren(
    ...data.map(([key, value]) => {
      const row = document.createElement('div');
      const label = document.createElement('dt');
      const details = document.createElement('dd');
      label.textContent = key;
      details.textContent = value;
      row.append(label, details);
      return row;
    }),
  );
}

function formatDuration(seconds: number): string {
  const n = Math.floor(seconds);
  return `${Math.floor(n / 60)}:${String(n % 60).padStart(2, '0')}`;
}

export function createInspector(panel: HTMLElement) {
  const histogramSection = panel.querySelector<HTMLElement>('[data-photo-histogram]')!;
  const chart = panel.querySelector('canvas')!;
  const chartStatus = panel.querySelector<HTMLElement>('[data-histogram-status]')!;
  const exposure = panel.querySelector<HTMLElement>('[data-photo-exposure]')!;
  const basicList = panel.querySelector('[data-photo-basics]')!;
  const exifSection = panel.querySelector<HTMLElement>('[data-photo-exif-section]')!;
  const exifList = panel.querySelector('[data-photo-exif]')!;
  const exifStatus = panel.querySelector<HTMLElement>('[data-photo-exif-status]')!;
  const modeButtons = [...panel.querySelectorAll<HTMLButtonElement>('[data-histogram-mode]')];
  const mapStatus = panel.querySelector<HTMLElement>('[data-photo-map-status]');
  const mapBox = panel.querySelector<HTMLElement>('[data-photo-map]');
  const mapFrame = panel.querySelector('[data-photo-map-frame]');
  const mapName = panel.querySelector('[data-photo-map-name]');
  const mapCoords = panel.querySelector('[data-photo-map-coordinates]');
  const mapAnchor = panel.querySelector<HTMLAnchorElement>('[data-photo-map-link]');

  function renderLocation(location: PublicPhotoLocation | null | undefined, signal: AbortSignal) {
    if (!mapBox || !mapFrame || !mapName || !mapCoords || !mapAnchor || !mapStatus) return;
    mapFrame.replaceChildren();
    mapFrame.removeAttribute('hidden');
    mapBox.hidden = !location;
    mapAnchor.removeAttribute('href');
    mapName.textContent = '';
    mapCoords.textContent = '';
    mapStatus.textContent = location ? '' : '未公开拍摄地点';
    if (!location) return;
    mapName.textContent = location.name;
    mapCoords.textContent = `${Math.abs(location.lat).toFixed(2)}° ${location.lat < 0 ? 'S' : 'N'} · ${Math.abs(location.lon).toFixed(2)}° ${location.lon < 0 ? 'W' : 'E'}`;
    mapAnchor.href = mapLink(location);
    void import('./location-map')
      .then(({ drawLocationMap }) => {
        if (!signal.aborted) drawLocationMap(mapFrame, location);
      })
      .catch(() => {
        if (!signal.aborted) mapFrame.setAttribute('hidden', '');
      });
  }

  let asset: InspectorAsset | null = null;
  let histogram: Histogram | null = null;
  let mode: 'rgb' | 'luma' = 'rgb';
  let controller: AbortController | null = null;
  let hasRead = false;

  function renderChart() {
    if (histogram) drawHistogram(chart, histogram, mode);
    chart.setAttribute('aria-label', `${mode === 'rgb' ? 'RGB' : '亮度'}像素分布：左侧暗部，右侧亮部`);
    for (const button of modeButtons)
      button.setAttribute('aria-pressed', String(button.dataset.histogramMode === mode));
  }
  window.matchMedia?.('(prefers-color-scheme: dark)').addEventListener?.('change', renderChart);
  for (const button of modeButtons)
    button.addEventListener('click', () => {
      mode = button.dataset.histogramMode === 'luma' ? 'luma' : 'rgb';
      renderChart();
    });

  function populate(data: InspectorAsset, cancel: AbortSignal) {
    const { element, kind, taken, full, original, durationMs, location } = data;
    renderLocation(location, cancel);
    const still = element instanceof HTMLImageElement ? element : new Image();
    if (still !== element && full) still.src = full;
    const isVideo = kind === 'video';
    const hasExif = !isVideo && !!(original || full);
    let bytes: number | undefined;
    const basics = () => {
      if (cancel.aborted) return;
      const rows: PhotoField[] = [['类型', kind === 'live_photo' ? '实况照片' : isVideo ? '视频' : '照片']];
      if (taken) rows.push(['日期', taken]);
      if (element instanceof HTMLVideoElement && element.videoWidth && element.videoHeight) {
        rows.push(['播放尺寸', `${element.videoWidth} × ${element.videoHeight} px`]);
      } else if (still.naturalWidth && still.naturalHeight) {
        rows.push([kind === 'image' ? '预览尺寸' : '封面尺寸', `${still.naturalWidth} × ${still.naturalHeight} px`]);
      }
      const duration =
        element instanceof HTMLVideoElement && Number.isFinite(element.duration) && element.duration > 0
          ? element.duration
          : (durationMs ?? 0) / 1000;
      if (duration > 0) rows.push(['时长', formatDuration(duration)]);
      if (bytes) rows.push(['原图大小', readablePhotoSize(bytes)]);
      setFields(basicList, rows);
    };
    basics();
    still.addEventListener('load', basics, { signal: cancel });
    if (element instanceof HTMLVideoElement) element.addEventListener('loadedmetadata', basics, { signal: cancel });
    histogram = null;
    histogramSection.hidden = isVideo;
    chart.hidden = true;
    chartStatus.textContent = isVideo ? '' : '正在读取像素…';
    for (const button of modeButtons) button.disabled = true;
    if (!isVideo)
      void imageHistogram(still)
        .then((result) => {
          if (cancel.aborted) return;
          histogram = result;
          chart.hidden = !result;
          chartStatus.textContent = result ? '' : '无法读取预览像素，直方图不可用。';
          for (const button of modeButtons) button.disabled = !result;
          renderChart();
          basics();
        })
        .catch(() => {
          if (!cancel.aborted) chartStatus.textContent = '无法计算直方图。';
        });
    exposure.hidden = true;
    setFields(exposure, []);
    exifSection.hidden = isVideo;
    setFields(exifList, []);
    exifStatus.textContent = hasExif ? '正在读取原图拍摄参数…' : '没有可读取的原图拍摄数据。';
    if (hasExif) {
      void readPhotoMetadata(original || full!, cancel)
        .then((result) => {
          if (cancel.aborted) return;
          bytes = result.bytes;
          basics();
          const summary = new Set(['光圈', '快门', 'ISO', '焦距']);
          const quick = result.fields.filter(([name]) => summary.has(name));
          setFields(exposure, quick);
          exposure.hidden = !quick.length;
          setFields(
            exifList,
            result.fields.filter(([name]) => !summary.has(name)),
          );
          exifStatus.textContent = result.fields.length
            ? ''
            : result.readable
              ? '没有读到可展示的 EXIF 数据。'
              : '无法读取原图拍摄数据。';
        })
        .catch(() => {
          if (!cancel.aborted) exifStatus.textContent = '无法读取原图拍摄数据（可能与跨域权限有关）。';
        });
    }
  }

  function start() {
    if (hasRead || panel.hidden || !asset) return;
    controller = new AbortController();
    hasRead = true;
    populate(asset, controller.signal);
  }
  return {
    set(next: InspectorAsset | null) {
      controller?.abort();
      hasRead = false;
      asset = next;
      start();
    },
    visible(value: boolean) {
      panel.hidden = !value;
      start();
    },
  };
}

export function enhanceSinglePhoto(root: HTMLElement) {
  const panel = root.querySelector<HTMLElement>('[data-photo-inspector]');
  const element = root.querySelector<HTMLImageElement | HTMLVideoElement>('figure video, figure img');
  if (!panel || !element) return;
  const data = root.dataset;
  const inspector = createInspector(panel);
  inspector.set({
    kind: data.kind ?? 'image',
    full: data.full,
    original: data.original,
    taken: data.date,
    durationMs: Number(data.duration),
    location: readPublicLocation(data.location),
    element,
  });
  inspector.visible(true);
}
