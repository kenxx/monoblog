import { useLayoutEffect, useState } from 'react';
import type { CSSProperties, RefObject } from 'react';

/** 弹层始终按视口定位，较窄屏幕收缩，底部空间不足时向上展开。 */
export function useSelectPosition(
  open: boolean,
  trigger: RefObject<HTMLButtonElement | null>,
  popup: RefObject<HTMLDivElement | null>,
) {
  const [position, setPosition] = useState<CSSProperties>({ position: 'fixed', visibility: 'hidden' });
  useLayoutEffect(() => {
    if (!open) return;
    let frame: number | undefined;
    function update() {
      const button = trigger.current;
      const list = popup.current;
      if (!button || !list) return;
      const bounds = button.getBoundingClientRect();
      const viewport = window.visualViewport;
      const viewportLeft = viewport?.offsetLeft ?? 0;
      const viewportTop = viewport?.offsetTop ?? 0;
      const viewportWidth = viewport?.width ?? window.innerWidth;
      const viewportHeight = viewport?.height ?? window.innerHeight;
      const padding = 8;
      const gap = 6;
      const width = Math.min(Math.max(bounds.width, 160), Math.max(0, viewportWidth - padding * 2));
      const left = Math.max(
        viewportLeft + padding,
        Math.min(bounds.left, viewportLeft + viewportWidth - width - padding),
      );
      const available = Math.max(0, viewportHeight - padding * 2);
      const below = Math.min(available, Math.max(0, viewportTop + viewportHeight - bounds.bottom - gap - padding));
      const above = Math.min(available, Math.max(0, bounds.top - viewportTop - gap - padding));
      const desiredHeight = Math.min(list.scrollHeight || 280, 280);
      const upwards = below < desiredHeight && above > below;
      const maxHeight = Math.min(280, upwards ? above : below);
      const height = Math.min(desiredHeight, maxHeight);
      const preferredTop = upwards ? bounds.top - gap - height : bounds.bottom + gap;
      const top = Math.max(
        viewportTop + padding,
        Math.min(preferredTop, viewportTop + viewportHeight - height - padding),
      );
      const next: CSSProperties = { position: 'fixed', visibility: 'visible', width, left, top, maxHeight };
      setPosition((current) =>
        Object.keys(next).every((key) => current[key as keyof CSSProperties] === next[key as keyof CSSProperties])
          ? current
          : next,
      );
    }
    function schedule() {
      if (frame !== undefined) return;
      if (!window.requestAnimationFrame) {
        update();
        return;
      }
      frame = window.requestAnimationFrame(() => {
        frame = undefined;
        update();
      });
    }
    update();
    window.addEventListener('resize', schedule);
    document.addEventListener('scroll', schedule, true);
    window.visualViewport?.addEventListener('resize', schedule);
    window.visualViewport?.addEventListener('scroll', schedule);
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(schedule);
    if (trigger.current) observer?.observe(trigger.current);
    if (popup.current) observer?.observe(popup.current);
    return () => {
      if (frame !== undefined) window.cancelAnimationFrame(frame);
      window.removeEventListener('resize', schedule);
      document.removeEventListener('scroll', schedule, true);
      window.visualViewport?.removeEventListener('resize', schedule);
      window.visualViewport?.removeEventListener('scroll', schedule);
      observer?.disconnect();
    };
  }, [open, trigger, popup]);
  return position;
}
