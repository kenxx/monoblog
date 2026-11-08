import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { CSSProperties, ReactNode } from 'react';
import { createPortal } from 'react-dom';

/** 只放大静态图片，不抢焦点或拦截内部 Link/Btn 的查看操作。 */
export function ThumbnailPreview({
  src,
  alt,
  children,
  disabled = false,
}: {
  src: string;
  alt: string;
  children: ReactNode;
  disabled?: boolean;
}) {
  const anchor = useRef<HTMLSpanElement>(null);
  const pointerFocus = useRef(false);
  const focusTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [visible, setVisible] = useState(false);
  const [portalRoot, setPortalRoot] = useState<Element | null>(null);
  const [position, setPosition] = useState<CSSProperties>({ position: 'fixed', visibility: 'hidden' });

  function show() {
    if (disabled || !src) return;
    setPortalRoot(anchor.current?.closest('[role="dialog"]') ?? document.body);
    setVisible(true);
  }
  useEffect(() => {
    if (disabled || !src) setVisible(false);
  }, [disabled, src]);
  useEffect(
    () => () => {
      if (focusTimer.current !== null) clearTimeout(focusTimer.current);
    },
    [],
  );
  useLayoutEffect(() => {
    if (!visible) return;
    function positionPreview() {
      const bounds = anchor.current?.getBoundingClientRect();
      if (!bounds) return;
      const viewport = window.visualViewport;
      const viewportLeft = viewport?.offsetLeft ?? 0;
      const viewportTop = viewport?.offsetTop ?? 0;
      const viewportWidth = viewport?.width ?? window.innerWidth;
      const viewportHeight = viewport?.height ?? window.innerHeight;
      const edge = 8;
      if (
        bounds.bottom < viewportTop ||
        bounds.top > viewportTop + viewportHeight ||
        bounds.right < viewportLeft ||
        bounds.left > viewportLeft + viewportWidth
      ) {
        setVisible(false);
        return;
      }
      const width = Math.max(0, Math.min(240, viewportWidth - edge * 2));
      const height = Math.max(0, Math.min(200, viewportHeight - edge * 2));
      const right = bounds.right + edge;
      const preferredLeft = right + width <= viewportLeft + viewportWidth - edge ? right : bounds.left - edge - width;
      const left = Math.max(viewportLeft + edge, Math.min(preferredLeft, viewportLeft + viewportWidth - width - edge));
      const top = Math.max(
        viewportTop + edge,
        Math.min(bounds.top + (bounds.height - height) / 2, viewportTop + viewportHeight - height - edge),
      );
      setPosition({ position: 'fixed', visibility: 'visible', width, height, left, top });
    }
    const hide = () => setVisible(false);
    positionPreview();
    window.addEventListener('resize', positionPreview);
    document.addEventListener('scroll', hide, true);
    window.visualViewport?.addEventListener('resize', positionPreview);
    window.visualViewport?.addEventListener('scroll', hide);
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(positionPreview);
    if (anchor.current) observer?.observe(anchor.current);
    return () => {
      window.removeEventListener('resize', positionPreview);
      document.removeEventListener('scroll', hide, true);
      window.visualViewport?.removeEventListener('resize', positionPreview);
      window.visualViewport?.removeEventListener('scroll', hide);
      observer?.disconnect();
    };
  }, [visible]);

  return (
    <span
      ref={anchor}
      className="inline-flex shrink-0"
      onPointerEnter={(event) => {
        if (event.pointerType === 'mouse' || event.pointerType === 'pen') show();
      }}
      onPointerLeave={() => {
        if (!anchor.current?.contains(document.activeElement)) setVisible(false);
      }}
      onPointerDownCapture={() => {
        // 触摸点按与鼠标点按会自行聚焦；仅键盘聚焦显示预览，移动端不冒出浮层。
        pointerFocus.current = true;
        setVisible(false);
        if (focusTimer.current !== null) clearTimeout(focusTimer.current);
        focusTimer.current = setTimeout(() => {
          pointerFocus.current = false;
          focusTimer.current = null;
        }, 0);
      }}
      onFocus={() => {
        if (!pointerFocus.current) show();
      }}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setVisible(false);
      }}
      onClickCapture={() => setVisible(false)}
      onKeyDown={(event) => {
        if (event.key === 'Escape') setVisible(false);
      }}
    >
      {children}
      {visible &&
        portalRoot &&
        createPortal(
          <div
            data-thumbnail-preview
            aria-hidden="true"
            style={position}
            className="pointer-events-none fixed z-50 overflow-hidden rounded-xl border border-neutral-200 bg-white p-2 shadow-xl"
          >
            <img src={src} alt={alt} className="h-full w-full rounded-lg bg-neutral-100 object-contain" />
          </div>,
          portalRoot,
        )}
    </span>
  );
}
