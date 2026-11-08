import {
  IconLayoutColumns,
  IconLeaf,
  IconMoon,
  IconSun,
  IconSunMoon,
  IconViewportNarrow,
  IconViewportWide,
} from '@tabler/icons-react';
import type { AdminTheme, AdminWidth, DisplayPreferences } from '../lib/display-preferences';
import { Btn } from './ui';

const THEMES = [
  { value: 'auto', label: '自动', icon: IconSunMoon, hint: '自动跟随系统明暗设置' },
  { value: 'light', label: '白色', icon: IconSun, hint: '白色主题' },
  { value: 'dark', label: '黑色', icon: IconMoon, hint: '黑色主题' },
  { value: 'sepia', label: '护眼', icon: IconLeaf, hint: '暖色背景与柔和文字' },
] as const;

const WIDTHS = [
  { value: 'narrow', label: '窄宽', icon: IconViewportNarrow },
  { value: 'half', label: '半宽', icon: IconLayoutColumns },
  { value: 'full', label: '全宽', icon: IconViewportWide },
] as const;

export function DisplayControls({
  theme,
  width,
  setTheme,
  setWidth,
}: DisplayPreferences & {
  setTheme: (theme: AdminTheme) => void;
  setWidth: (width: AdminWidth) => void;
}) {
  const themeIndex = THEMES.findIndex((item) => item.value === theme);
  const selectedTheme = THEMES[themeIndex]!;
  const nextTheme = THEMES[(themeIndex + 1) % THEMES.length]!;
  const widthIndex = WIDTHS.findIndex((item) => item.value === width);
  const selectedWidth = WIDTHS[widthIndex]!;
  const nextWidth = WIDTHS[(widthIndex + 1) % WIDTHS.length]!;
  const ThemeIcon = selectedTheme.icon;
  const WidthIcon = selectedWidth.icon;
  const themeLabel = `主题：${selectedTheme.label}，点击切换为${nextTheme.label}`;
  const widthLabel = `页面宽度：${selectedWidth.label}，点击切换为${nextWidth.label}`;
  return (
    <div role="group" aria-label="显示设置" className="flex shrink-0 items-center gap-1">
      <Btn
        variant="ghost"
        size="sm"
        aria-label={themeLabel}
        title={`${themeLabel} · ${selectedTheme.hint}`}
        icon={<ThemeIcon size={16} />}
        onClick={() => setTheme(nextTheme.value)}
      >
        {selectedTheme.label}
      </Btn>
      <Btn
        variant="ghost"
        size="sm"
        aria-label={widthLabel}
        title={widthLabel}
        icon={<WidthIcon size={16} />}
        onClick={() => setWidth(nextWidth.value)}
      >
        {selectedWidth.label}
      </Btn>
    </div>
  );
}
