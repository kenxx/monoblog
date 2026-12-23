import { readPublicLocation } from '../lib/photo-inspector/location';
import { createInspector, enhanceSinglePhoto } from '../lib/photo-inspector/inspector';

/** Enhance normal photo links only where the native modal dialog is supported. */
export function enhanceGallery(root: HTMLElement) {
  const dialog = root.querySelector<HTMLDialogElement>('[data-gallery-viewer]');
  if (!dialog || typeof dialog.showModal !== 'function') return;
  const tiles = Array.from(root.querySelectorAll<HTMLAnchorElement>('a[data-gallery-photo]'));
  const title = dialog.querySelector<HTMLElement>('[data-gallery-title]');
  const count = dialog.querySelector<HTMLElement>('[data-gallery-count]');
  const date = dialog.querySelector<HTMLTimeElement>('[data-gallery-date]');
  const media = dialog.querySelector<HTMLElement>('[data-gallery-media]');
  const detail = dialog.querySelector<HTMLAnchorElement>('[data-gallery-detail]');
  const close = dialog.querySelector<HTMLButtonElement>('[data-gallery-close]');
  const prev = dialog.querySelector<HTMLButtonElement>('[data-gallery-prev]');
  const next = dialog.querySelector<HTMLButtonElement>('[data-gallery-next]');
  const info = dialog.querySelector<HTMLButtonElement>('[data-gallery-info]');
  const panel = dialog.querySelector<HTMLElement>('[data-photo-inspector]');
  const inspector = panel ? createInspector(panel) : null;
  const filmstrip = dialog.querySelector<HTMLElement>('[data-gallery-filmstrip]');
  const wide = typeof matchMedia === 'function' ? matchMedia('(min-width: 56rem)') : null;
  let infoOverride: boolean | null = null;
  function syncPanel() {
    const open = infoOverride ?? wide?.matches ?? false;
    if (open === false && panel?.contains(document.activeElement)) info?.focus();
    info?.setAttribute('aria-expanded', String(open));
    inspector?.visible(open);
  }

  const zoom = dialog.querySelector<HTMLButtonElement>('[data-gallery-zoom]');
  if (!title || !count || !date || !media || !detail || !close || !prev || !next || !zoom || !tiles.length) return;

  let opener: HTMLAnchorElement | null = null;
  let index = -1;
  let touch: { x: number; y: number } | null = null;

  function resetZoom() {
    media!.removeAttribute('data-zoomed');
    media!.scrollLeft = 0;
    media!.scrollTop = 0;
    zoom!.setAttribute('aria-pressed', 'false');
    zoom!.setAttribute('aria-label', '放大照片');
  }

  function show(at: number) {
    if (at < 0 || at >= tiles.length) return;
    const tile = tiles[at];
    const { full, original, video, kind, title: caption, date: taken, duration, location } = tile.dataset;
    const label = caption ?? '';
    const playback = kind !== 'image' && video;
    const asset = playback ? document.createElement('video') : document.createElement('img');
    if (asset instanceof HTMLVideoElement) {
      asset.controls = true;
      asset.playsInline = true;
      asset.preload = 'none';
      asset.poster = full ?? '';
      asset.muted = kind === 'live_photo';
      asset.loop = kind === 'live_photo';
      asset.setAttribute('aria-label', kind === 'live_photo' ? '播放实况：' + label : '播放视频：' + label);
      asset.src = video!;
    } else {
      asset.alt = label;
      asset.src = full || tile.querySelector('img')?.src || '';
    }
    index = at;
    title!.textContent = label;
    count!.textContent = `${String(index + 1).padStart(2, '0')} / ${String(tiles.length).padStart(2, '0')}`;
    date!.textContent = taken || '';
    date!.dateTime = taken || '';
    detail!.setAttribute('href', tile.getAttribute('href') ?? '/albums/');
    const activeControl = document.activeElement;
    prev!.disabled = index === 0;
    next!.disabled = index === tiles.length - 1;
    zoom!.hidden = asset instanceof HTMLVideoElement;
    if (
      (activeControl === prev && prev!.disabled) ||
      (activeControl === next && next!.disabled) ||
      (activeControl === zoom && zoom!.hidden)
    )
      close!.focus();
    resetZoom();
    media!.replaceChildren(asset);
    inspector?.set({
      kind: kind ?? 'image',
      full,
      original,
      taken,
      durationMs: Number(duration),
      location: readPublicLocation(location),
      element: asset,
    });
    if (filmstrip) {
      const keepFocus = filmstrip.contains(activeControl);
      const first = Math.max(0, Math.min(tiles.length - 9, index - 4));
      const buttons = tiles.slice(first, first + 9).map((link, offset) => {
        const n = first + offset;
        const button = document.createElement('button');
        button.type = 'button';
        button.setAttribute('aria-label', link.dataset.title || `照片 ${n + 1}`);
        button.setAttribute('aria-current', n === index ? 'true' : 'false');
        const thumbnail = document.createElement('img');
        thumbnail.alt = '';
        thumbnail.src = link.querySelector('img')?.src || '';
        const number = document.createElement('span');
        number.setAttribute('aria-hidden', 'true');
        number.textContent = String(n + 1).padStart(2, '0');
        button.append(thumbnail, number);
        button.addEventListener('click', () => show(n));
        return button;
      });
      filmstrip.replaceChildren(...buttons);
      filmstrip.hidden = tiles.length < 2;
      const selected = buttons[index - first];
      if (keepFocus) selected?.focus({ preventScroll: true });
      if (selected && !filmstrip.hidden) {
        const rail = filmstrip.getBoundingClientRect();
        const thumb = selected.getBoundingClientRect();
        if (thumb.left < rail.left) filmstrip.scrollLeft += thumb.left - rail.left;
        else if (thumb.right > rail.right) filmstrip.scrollLeft += thumb.right - rail.right;
      }
    }
  }

  root.addEventListener('click', (event) => {
    if (
      event.defaultPrevented ||
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey
    )
      return;
    if (!(event.target instanceof Element)) return;
    const tile = event.target.closest<HTMLAnchorElement>('a[data-gallery-photo]');
    const at = tile ? tiles.indexOf(tile) : -1;
    if (at < 0 || dialog.open) return;
    try {
      dialog.showModal();
    } catch {
      media.replaceChildren();
      return; // fallback link stays usable
    }
    event.preventDefault();
    opener = tile;
    syncPanel();
    show(at);
    close.focus();
  });
  info?.addEventListener('click', () => {
    infoOverride = info.getAttribute('aria-expanded') !== 'true';
    syncPanel();
  });
  wide?.addEventListener('change', () => {
    if (dialog.open) syncPanel();
  });
  close.addEventListener('click', () => dialog.close());
  prev.addEventListener('click', () => show(index - 1));
  next.addEventListener('click', () => show(index + 1));
  zoom.addEventListener('click', () => {
    if (media.hasAttribute('data-zoomed')) return resetZoom();
    media.setAttribute('data-zoomed', '');
    zoom.setAttribute('aria-pressed', 'true');
    zoom.setAttribute('aria-label', '恢复原大小');
  });
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) dialog.close();
  });
  dialog.addEventListener('keydown', (event) => {
    if (event.defaultPrevented || event.target instanceof HTMLVideoElement || media.hasAttribute('data-zoomed')) return;
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.preventDefault();
      show(index + (event.key === 'ArrowLeft' ? -1 : 1));
    }
  });
  media.addEventListener(
    'touchstart',
    (event) => {
      const first = event.touches[0];
      touch =
        first &&
        event.touches.length === 1 &&
        !media.hasAttribute('data-zoomed') &&
        !(event.target instanceof HTMLVideoElement)
          ? { x: first.clientX, y: first.clientY }
          : null;
    },
    { passive: true },
  );
  media.addEventListener('touchcancel', () => {
    touch = null;
  });
  media.addEventListener(
    'touchend',
    (event) => {
      const first = event.changedTouches[0];
      if (touch && first) {
        const dx = first.clientX - touch.x;
        const dy = first.clientY - touch.y;
        if (Math.abs(dx) > 55 && Math.abs(dx) > Math.abs(dy) * 1.5) show(index + (dx > 0 ? -1 : 1));
      }
      touch = null;
    },
    { passive: true },
  );
  dialog.addEventListener('close', () => {
    inspector?.set(null);
    media.replaceChildren();
    index = -1;
    touch = null;
    opener?.focus({ preventScroll: true });
    opener = null;
  });
}

if (typeof document !== 'undefined') {
  document.querySelectorAll<HTMLElement>('[data-gallery-wall]').forEach(enhanceGallery);
  document.querySelectorAll<HTMLElement>('[data-gallery-single]').forEach(enhanceSinglePhoto);
}
