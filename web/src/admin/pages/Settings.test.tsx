// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SettingsPage } from './Settings';

const mocks = vi.hoisted(() => ({
  getSettings: vi.fn(),
  saveSettings: vi.fn(),
  listBuilds: vi.fn(),
  triggerBuild: vi.fn(),
}));
vi.mock('../api/client', () => ({ adminApi: mocks }));
vi.mock('./S3StorageSettings', () => ({ S3StorageSettings: () => <div data-storage-settings /> }));
vi.mock('./AiSettings', () => ({ AiSettings: () => <div data-ai-settings /> }));

const settings = {
  site_title: '测试站点',
  site_subtitle: '站点副标题',
  comments_default: '1',
  cdn_url: '',
  posts_per_page: '12',
};
let root: ReturnType<typeof createRoot>;

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById('root')!);
  vi.resetAllMocks();
  mocks.getSettings.mockResolvedValue(settings);
  mocks.saveSettings.mockResolvedValue({ ok: true });
  mocks.listBuilds.mockResolvedValue({ builds: [] });
  mocks.triggerBuild.mockResolvedValue({ ok: true, duration_ms: 100, pages: 5, warnings: 0 });
});
afterEach(async () => {
  await act(() => root.unmount());
});

async function render() {
  await act(() => root.render(<SettingsPage />));
}
function checkbox() {
  return document.querySelector<HTMLInputElement>('input[name="article_gallery_enabled"]');
}
function button(label: string) {
  return [...document.querySelectorAll('button')].find((item) => item.textContent === label);
}
async function click(label: string) {
  await act(() => button(label)!.click());
}
function deferred<T>() {
  let resolve!: (value: T) => void, reject!: (error: unknown) => void;
  return {
    promise: new Promise<T>((done, fail) => {
      resolve = done;
      reject = fail;
    }),
    resolve: (value: T) => resolve(value),
    reject: (error: unknown) => reject(error),
  };
}

describe('文章相册显示设置', () => {
  it('旧设置缺少开关时默认隐藏，保存明确提交0并保留其他设置', async () => {
    await render();
    expect(checkbox()!.checked).toBe(false);
    expect(document.body.textContent).toContain('显示文章相册');
    expect(document.body.textContent).toContain('默认隐藏');
    expect(document.body.textContent).toContain('文章封面和正文图片');
    await click('保存设置');
    expect(mocks.saveSettings).toHaveBeenCalledWith({ ...settings, article_gallery_enabled: '0' });
    expect(mocks.triggerBuild).not.toHaveBeenCalled();
    expect(document.body.textContent).toContain('已保存，更新网站后生效');
  });

  it('显式启用的配置加载为开启，原样保存为1', async () => {
    mocks.getSettings.mockResolvedValue({ ...settings, article_gallery_enabled: '1' });
    await render();
    expect(checkbox()!.checked).toBe(true);
    await click('保存设置');
    expect(mocks.saveSettings).toHaveBeenCalledWith({ ...settings, article_gallery_enabled: '1' });
  });

  it('切换开关分别保存1和0，修改后清除已保存提示，网站更新仍独立执行', async () => {
    await render();
    await act(() => checkbox()!.click());
    expect(checkbox()!.checked).toBe(true);
    await click('保存设置');
    expect(mocks.saveSettings.mock.calls[0][0].article_gallery_enabled).toBe('1');
    expect(document.body.textContent).toContain('已保存，更新网站后生效');
    await act(() => checkbox()!.click());
    expect(checkbox()!.checked).toBe(false);
    expect(document.body.textContent).not.toContain('已保存，更新网站后生效');
    await click('保存设置');
    expect(mocks.saveSettings.mock.calls[1][0].article_gallery_enabled).toBe('0');
    expect(mocks.triggerBuild).not.toHaveBeenCalled();
    await click('更新网站');
    expect(mocks.triggerBuild).toHaveBeenCalledTimes(1);
    expect(mocks.saveSettings).toHaveBeenCalledTimes(2);
  });

  it('加载失败时不显示可保存表单，也不以默认关闭值覆盖未知配置', async () => {
    mocks.getSettings.mockRejectedValueOnce(new Error('获取站点配置失败'));
    await render();
    expect(document.body.textContent).toContain('获取站点配置失败');
    expect(button('重新加载站点设置')).toBeDefined();
    expect(button('保存设置')).toBeUndefined();
    expect(checkbox()).toBeNull();
    expect(mocks.saveSettings).not.toHaveBeenCalled();
    expect(mocks.triggerBuild).not.toHaveBeenCalled();
  });

  it('保存未完成时禁止发布和重复保存，成功后发布读取已保存配置', async () => {
    const pending = deferred<unknown>();
    let savedTitle = settings.site_title;
    let publishedTitle = '';
    mocks.saveSettings.mockImplementation(async (input: typeof settings) => {
      await pending.promise;
      savedTitle = input.site_title;
      return { ok: true };
    });
    mocks.triggerBuild.mockImplementation(async () => {
      publishedTitle = savedTitle;
      return { ok: true, duration_ms: 1, pages: 1, warnings: 0 };
    });
    await render();
    const title = document.querySelector<HTMLInputElement>('input:not([type="checkbox"])')!;
    await act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(title, '新站点标题');
      title.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const save = button('保存设置')!,
      build = button('更新网站')!;
    await act(() => {
      save.click();
      save.click();
      build.click();
    });
    expect(mocks.saveSettings).toHaveBeenCalledTimes(1);
    expect(mocks.triggerBuild).not.toHaveBeenCalled();
    expect(build.disabled).toBe(true);
    await act(() => pending.resolve({ ok: true }));
    await click('更新网站');
    expect(publishedTitle).toBe('新站点标题');
  });

  it('发布期间冻结站点表单并禁止保存，失败后恢复独立重试', async () => {
    const pending = deferred<unknown>();
    mocks.triggerBuild.mockReturnValueOnce(pending.promise);
    await render();
    const save = button('保存设置')!,
      build = button('更新网站')!;
    await act(() => {
      build.click();
      build.click();
      save.click();
    });
    expect(mocks.triggerBuild).toHaveBeenCalledTimes(1);
    expect(mocks.saveSettings).not.toHaveBeenCalled();
    expect(save.disabled).toBe(true);
    expect(checkbox()!.closest('fieldset')!.disabled).toBe(true);
    await act(() => pending.reject(new Error('网站更新失败')));
    expect(save.disabled).toBe(false);
    expect(checkbox()!.closest('fieldset')!.disabled).toBe(false);
    expect(document.body.textContent).toContain('网站更新失败');
    await click('保存设置');
    expect(mocks.saveSettings).toHaveBeenCalledTimes(1);
  });
});
