import { useCallback, useLayoutEffect, useRef, useState } from 'react';

export type AdminTheme = 'auto' | 'light' | 'dark' | 'sepia';
export type ResolvedAdminTheme = Exclude<AdminTheme, 'auto'>;
export type AdminWidth = 'narrow' | 'half' | 'full';
export interface DisplayPreferences {
  theme: AdminTheme;
  width: AdminWidth;
}

export const DISPLAY_STORAGE_KEY = 'monoblog.admin.display';

function initialPreferences(): DisplayPreferences {
  const defaults: DisplayPreferences = { theme: 'auto', width: 'narrow' };
  try {
    const stored: unknown = JSON.parse(window.localStorage.getItem(DISPLAY_STORAGE_KEY) ?? 'null');
    if (!stored || typeof stored !== 'object') return defaults;
    const preference = stored as Partial<DisplayPreferences>;
    return {
      theme:
        preference.theme === 'auto' ||
        preference.theme === 'light' ||
        preference.theme === 'dark' ||
        preference.theme === 'sepia'
          ? preference.theme
          : defaults.theme,
      width:
        preference.width === 'full' || preference.width === 'half' || preference.width === 'narrow'
          ? preference.width
          : defaults.width,
    };
  } catch {
    return defaults;
  }
}

function systemDarkMode() {
  try {
    return window.matchMedia?.('(prefers-color-scheme: dark)').matches ?? false;
  } catch {
    return false;
  }
}

/** 文档属性覆盖 body 中的 portal；离开后台时恢复原属性。 */
export function useDisplayPreferences() {
  const [preferences, setPreferences] = useState(initialPreferences);
  const [systemDark, setSystemDark] = useState(systemDarkMode);
  const current = useRef(preferences);
  const resolvedTheme: ResolvedAdminTheme =
    preferences.theme === 'auto' ? (systemDark ? 'dark' : 'light') : preferences.theme;

  useLayoutEffect(() => {
    const element = document.documentElement;
    const previousTheme = element.getAttribute('data-admin-theme');
    const previousPreference = element.getAttribute('data-admin-theme-preference');
    const previousWidth = element.getAttribute('data-admin-width');
    return () => {
      for (const [attribute, previous] of [
        ['data-admin-theme', previousTheme],
        ['data-admin-theme-preference', previousPreference],
        ['data-admin-width', previousWidth],
      ] as const) {
        if (previous === null) element.removeAttribute(attribute);
        else element.setAttribute(attribute, previous);
      }
    };
  }, []);

  useLayoutEffect(() => {
    let media: MediaQueryList | undefined;
    try {
      media = window.matchMedia?.('(prefers-color-scheme: dark)');
    } catch {
      /* 媒体查询不可用时，自动模式使用白色主题。 */
    }
    if (!media) return;
    setSystemDark(media.matches);
    const change = () => setSystemDark(media.matches);
    if (typeof media.addEventListener === 'function') {
      media.addEventListener('change', change);
      return () => media.removeEventListener('change', change);
    }
    // 兼容仅提供 addListener 的旧浏览器。
    media.addListener?.(change);
    return () => media.removeListener?.(change);
  }, []);

  useLayoutEffect(() => {
    document.documentElement.dataset.adminTheme = resolvedTheme;
    document.documentElement.dataset.adminThemePreference = preferences.theme;
    document.documentElement.dataset.adminWidth = preferences.width;
  }, [preferences, resolvedTheme]);

  const update = useCallback((next: DisplayPreferences) => {
    current.current = next;
    setPreferences(next);
    try {
      window.localStorage.setItem(DISPLAY_STORAGE_KEY, JSON.stringify(next));
    } catch {
      /* 无法保存时，本次会话的显示选择仍然生效。 */
    }
  }, []);

  const setTheme = useCallback((theme: AdminTheme) => update({ ...current.current, theme }), [update]);
  const setWidth = useCallback((width: AdminWidth) => update({ ...current.current, width }), [update]);
  return { ...preferences, resolvedTheme, setTheme, setWidth };
}
