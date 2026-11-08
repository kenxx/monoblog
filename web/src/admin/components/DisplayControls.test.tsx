// @vitest-environment jsdom
import { act, StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { createPortal } from 'react-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DISPLAY_STORAGE_KEY, useDisplayPreferences } from '../lib/display-preferences';
import type { AdminTheme, AdminWidth } from '../lib/display-preferences';
import { DisplayControls } from './DisplayControls';

const QUERY = '(prefers-color-scheme: dark)';
const ATTRIBUTES = ['data-admin-theme', 'data-admin-theme-preference', 'data-admin-width'] as const;
let root: ReturnType<typeof createRoot>;
let mounted = false;
let system: ReturnType<typeof installSystem>;

function installSystem(dark = false, legacy = false) {
  const listeners = new Set<(event: MediaQueryListEvent) => void>();
  const add = vi.fn((listener: (event: MediaQueryListEvent) => void) => listeners.add(listener));
  const remove = vi.fn((listener: (event: MediaQueryListEvent) => void) => listeners.delete(listener));
  const media = {
    matches: dark,
    media: QUERY,
    ...(legacy
      ? { addListener: add, removeListener: remove }
      : {
          addEventListener: vi.fn((type: string, listener: (event: MediaQueryListEvent) => void) => {
            if (type === 'change') add(listener);
          }),
          removeEventListener: vi.fn((type: string, listener: (event: MediaQueryListEvent) => void) => {
            if (type === 'change') remove(listener);
          }),
        }),
  };
  const match = vi.fn(() => media);
  vi.stubGlobal('matchMedia', match);
  return {
    listeners,
    match,
    add,
    remove,
    emit(dark: boolean) {
      media.matches = dark;
      for (const listener of listeners) listener({ matches: dark, media: QUERY } as MediaQueryListEvent);
    },
  };
}

function Harness() {
  const display = useDisplayPreferences();
  return (
    <>
      <DisplayControls {...display} />
      <main className="admin-container">写作区域</main>
      {createPortal(<div id="display-portal">浮动面板</div>, document.body)}
    </>
  );
}

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  document.body.innerHTML = '<div id="root"></div>';
  for (const attribute of ATTRIBUTES) document.documentElement.removeAttribute(attribute);
  localStorage.clear();
  system = installSystem();
  root = createRoot(document.getElementById('root')!);
});

afterEach(async () => {
  if (mounted) await act(() => root.unmount());
  mounted = false;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  for (const attribute of ATTRIBUTES) document.documentElement.removeAttribute(attribute);
});

async function render(strict = false) {
  await act(() =>
    root.render(
      strict ? (
        <StrictMode>
          <Harness />
        </StrictMode>
      ) : (
        <Harness />
      ),
    ),
  );
  mounted = true;
}
async function unmount() {
  await act(() => root.unmount());
  mounted = false;
}
async function reopen() {
  await unmount();
  root = createRoot(document.getElementById('root')!);
  await render();
}
function themeButton() {
  return document.querySelector<HTMLButtonElement>('button[aria-label^="主题："]')!;
}
function widthButton() {
  return document.querySelector<HTMLButtonElement>('button[aria-label^="页面宽度："]')!;
}
async function chooseTheme(chosen: AdminTheme) {
  for (let step = 0; step < 4; step++) {
    if (preference() === chosen) return;
    await act(() => themeButton().click());
  }
  expect(preference()).toBe(chosen);
}
async function chooseWidth(chosen: AdminWidth) {
  for (let step = 0; step < 3; step++) {
    if (document.documentElement.dataset.adminWidth === chosen) return;
    await act(() => widthButton().click());
  }
  expect(document.documentElement.dataset.adminWidth).toBe(chosen);
}
async function systemTheme(dark: boolean) {
  await act(() => system.emit(dark));
}
function theme() {
  return document.documentElement.dataset.adminTheme;
}
function preference() {
  return document.documentElement.dataset.adminThemePreference;
}

describe('后台显示偏好', () => {
  it('首次默认自动与窄宽，实时跟随系统且不写入显式偏好，portal 继承解析后的主题', async () => {
    system = installSystem(true);
    await render();
    expect(preference()).toBe('auto');
    expect(themeButton().getAttribute('aria-label')).toBe('主题：自动，点击切换为白色');
    expect(themeButton().textContent).toBe('自动');
    expect(theme()).toBe('dark');
    expect(document.documentElement.dataset.adminWidth).toBe('narrow');
    expect(widthButton().getAttribute('aria-label')).toBe('页面宽度：窄宽，点击切换为半宽');
    expect(widthButton().textContent).toBe('窄宽');
    expect(localStorage.getItem(DISPLAY_STORAGE_KEY)).toBeNull();
    await systemTheme(false);
    expect(theme()).toBe('light');
    await systemTheme(true);
    expect(theme()).toBe('dark');
    expect(themeButton().textContent).toBe('自动');
    expect(localStorage.getItem(DISPLAY_STORAGE_KEY)).toBeNull();
    expect(document.getElementById('display-portal')?.closest('[data-admin-theme="dark"]')).toBe(
      document.documentElement,
    );
    expect(system.match).toHaveBeenCalledWith(QUERY);
  });

  it('白色、黑色与护眼不会被系统变化覆盖，切回自动立即采用当前系统主题', async () => {
    await render();
    for (const chosen of ['light', 'dark', 'sepia'] as const) {
      await chooseTheme(chosen);
      await systemTheme(true);
      expect(theme()).toBe(chosen);
      await systemTheme(false);
      expect(theme()).toBe(chosen);
      expect(preference()).toBe(chosen);
    }
    await systemTheme(true);
    await chooseTheme('auto');
    expect(preference()).toBe('auto');
    expect(theme()).toBe('dark');
    await systemTheme(false);
    expect(theme()).toBe('light');
  });

  it.each(['auto', 'light', 'dark', 'sepia'] as const)('%s 模式和宽度保存并在重开后恢复', async (chosen) => {
    system = installSystem(true);
    await render();
    await chooseTheme(chosen);
    await chooseWidth('full');
    expect(JSON.parse(localStorage.getItem(DISPLAY_STORAGE_KEY)!)).toEqual({ theme: chosen, width: 'full' });
    await reopen();
    expect(preference()).toBe(chosen);
    const label = { auto: '自动', light: '白色', dark: '黑色', sepia: '护眼' }[chosen];
    expect(themeButton().getAttribute('aria-label')).toMatch(new RegExp(`^主题：${label}，点击切换为`));
    expect(themeButton().textContent).toBe(label);
    expect(theme()).toBe(chosen === 'auto' ? 'dark' : chosen);
    expect(document.documentElement.dataset.adminWidth).toBe('full');
    expect(widthButton().getAttribute('aria-label')).toBe('页面宽度：全宽，点击切换为窄宽');
    expect(widthButton().textContent).toBe('全宽');
  });

  it('两个带图标的小按钮显示当前模式，分别循环主题与宽度并回到起点', async () => {
    await render();
    expect(document.querySelectorAll('button')).toHaveLength(2);
    expect(themeButton().textContent).toBe('自动');
    expect(widthButton().textContent).toBe('窄宽');
    expect(themeButton().querySelector('svg')).not.toBeNull();
    expect(widthButton().querySelector('svg')).not.toBeNull();
    expect(document.querySelector('select,[role="combobox"],[aria-pressed]')).toBeNull();
    for (const chosen of ['light', 'dark', 'sepia', 'auto'] as const) {
      await act(() => themeButton().click());
      expect(preference()).toBe(chosen);
      expect(themeButton().textContent).toBe({ auto: '自动', light: '白色', dark: '黑色', sepia: '护眼' }[chosen]);
      expect(theme()).toBe(chosen === 'auto' ? 'light' : chosen);
      expect(JSON.parse(localStorage.getItem(DISPLAY_STORAGE_KEY)!)).toEqual({ theme: chosen, width: 'narrow' });
    }
    for (const width of ['half', 'full', 'narrow'] as const) {
      await act(() => widthButton().click());
      expect(document.documentElement.dataset.adminWidth).toBe(width);
      expect(widthButton().textContent).toBe({ narrow: '窄宽', half: '半宽', full: '全宽' }[width]);
      expect(JSON.parse(localStorage.getItem(DISPLAY_STORAGE_KEY)!)).toEqual({ theme: 'auto', width });
    }
    expect(themeButton().getAttribute('aria-label')).toBe('主题：自动，点击切换为白色');
    expect(widthButton().getAttribute('aria-label')).toBe('页面宽度：窄宽，点击切换为半宽');
  });

  it.each(['light', 'dark'] as const)('旧存储 %s 优先于系统，保留既有半宽选择', async (chosen) => {
    system = installSystem(chosen === 'light');
    localStorage.setItem(DISPLAY_STORAGE_KEY, JSON.stringify({ theme: chosen, width: 'half' }));
    await render();
    expect(theme()).toBe(chosen);
    expect(preference()).toBe(chosen);
    expect(widthButton().getAttribute('aria-label')).toBe('页面宽度：半宽，点击切换为全宽');
    await systemTheme(chosen === 'dark');
    expect(theme()).toBe(chosen);
  });

  it.each(['{invalid', 'null', '{"theme":"unknown","width":"huge"}'])(
    '损坏或不支持的存储值 %s 回到自动与窄宽',
    async (stored) => {
      localStorage.setItem(DISPLAY_STORAGE_KEY, stored);
      await render();
      expect(preference()).toBe('auto');
      expect(theme()).toBe('light');
      expect(document.documentElement.dataset.adminWidth).toBe('narrow');
    },
  );

  it.each(['missing', 'throws'])('媒体查询 %s 时自动回退白色，仍能手动选择护眼', async (failure) => {
    vi.stubGlobal(
      'matchMedia',
      failure === 'missing'
        ? undefined
        : vi.fn(() => {
            throw new Error('Disabled');
          }),
    );
    await render();
    expect(preference()).toBe('auto');
    expect(theme()).toBe('light');
    await chooseTheme('sepia');
    expect(theme()).toBe('sepia');
  });

  it('无法读取或写入 localStorage 时主题和宽度选择仍生效', async () => {
    vi.spyOn(window, 'localStorage', 'get').mockImplementation(() => {
      throw new DOMException('Disabled', 'SecurityError');
    });
    await render();
    await chooseTheme('sepia');
    await chooseWidth('full');
    expect(theme()).toBe('sepia');
    expect(document.documentElement.dataset.adminWidth).toBe('full');
    await chooseTheme('auto');
    await systemTheme(true);
    expect(theme()).toBe('dark');
  });

  it('存储配额不足时快速连续更新主题和宽度不会覆盖彼此', async () => {
    localStorage.setItem(DISPLAY_STORAGE_KEY, JSON.stringify({ theme: 'dark', width: 'half' }));
    const save = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('Full', 'QuotaExceededError');
    });
    await render();
    await act(() => {
      themeButton().click();
      widthButton().click();
    });
    expect(theme()).toBe('sepia');
    expect(preference()).toBe('sepia');
    expect(document.documentElement.dataset.adminWidth).toBe('full');
    expect(save).toHaveBeenCalledTimes(2);
  });

  it('StrictMode 只保留一个媒体监听，卸载清理并恢复三个原有文档属性', async () => {
    for (const attribute of ATTRIBUTES) document.documentElement.setAttribute(attribute, `original-${attribute}`);
    await render(true);
    expect(system.listeners.size).toBe(1);
    await systemTheme(true);
    expect(theme()).toBe('dark');
    await unmount();
    expect(system.listeners.size).toBe(0);
    for (const attribute of ATTRIBUTES)
      expect(document.documentElement.getAttribute(attribute)).toBe(`original-${attribute}`);
    system.emit(false);
    expect(document.documentElement.getAttribute('data-admin-theme')).toBe('original-data-admin-theme');
    expect(document.getElementById('display-portal')).toBeNull();
  });

  it('旧媒体监听 API 也实时更新并在卸载时移除监听', async () => {
    system = installSystem(false, true);
    await render();
    expect(system.listeners.size).toBe(1);
    await systemTheme(true);
    expect(theme()).toBe('dark');
    await unmount();
    expect(system.listeners.size).toBe(0);
    expect(system.remove).toHaveBeenCalled();
  });

  it('离开后台后不留下主题、主题偏好或宽度给公开页面', async () => {
    await render();
    await chooseTheme('sepia');
    await chooseWidth('full');
    await unmount();
    for (const attribute of ATTRIBUTES) expect(document.documentElement.hasAttribute(attribute)).toBe(false);
    expect(system.listeners.size).toBe(0);
  });
});
