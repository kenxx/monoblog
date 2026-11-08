// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AiSettings } from './AiSettings';
import { aiSettingsFields, aiSettingsInput } from './ai-settings-form';
import type { AiSettingsView } from '../api/ai';

const mocks = vi.hoisted(() => ({ getSettings: vi.fn(), saveSettings: vi.fn() }));
vi.mock('../api/ai', () => ({ aiApi: mocks }));
const config: AiSettingsView = {
  enabled: true,
  provider: 'openai',
  base_url: '',
  model: 'test-model',
  temperature: 0.7,
  max_output_tokens: 4096,
  searxng_url: '',
  api_key_set: true,
};
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById('root')!);
  vi.resetAllMocks();
  mocks.getSettings.mockResolvedValue(config);
  mocks.saveSettings.mockImplementation((input) => Promise.resolve({ ...input, api_key_set: !input.clear_api_key }));
});
afterEach(async () => {
  await act(() => root.unmount());
});
async function render() {
  await act(() => root.render(<AiSettings />));
}
function button(label: string) {
  return [...document.querySelectorAll('button')].find((element) => element.textContent === label)!;
}
async function input(name: string, value: string) {
  const element = document.querySelector<HTMLInputElement>(`input[name="${name}"]`)!;
  await act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(element, value);
    element.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

describe('私有 AI 设置', () => {
  it('不回填已保存的密钥，独立保存配置并清空新输入', async () => {
    await render();
    expect(document.querySelector<HTMLInputElement>('input[name="ai_api_key"]')!.value).toBe('');
    expect(document.body.textContent).toContain('密钥不会回显');
    await input('ai_model', 'new-model');
    await input('ai_api_key', 'replacement-test-key');
    await input('ai_searxng_url', 'http://localhost:8080/search');
    await act(() => button('保存 AI 配置').click());
    const { api_key_set: _keySet, ...fields } = config;
    expect(mocks.saveSettings).toHaveBeenCalledWith({
      ...fields,
      model: 'new-model',
      searxng_url: 'http://localhost:8080/search',
      api_key: 'replacement-test-key',
      clear_api_key: false,
    });
    expect(document.querySelector<HTMLInputElement>('input[name="ai_api_key"]')!.value).toBe('');
    expect(document.body.textContent).toContain('下次请求生效');
  });

  it('密钥留空保留，重复点击只提交一次；保存期间冻结控件', async () => {
    let finish!: (view: AiSettingsView) => void;
    mocks.saveSettings.mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    await render();
    const save = button('保存 AI 配置');
    await act(() => {
      save.click();
      save.click();
    });
    expect(mocks.saveSettings).toHaveBeenCalledTimes(1);
    expect(mocks.saveSettings.mock.calls[0][0]).not.toHaveProperty('api_key');
    expect(document.querySelector('fieldset')!.disabled).toBe(true);
    await act(() => finish(config));
    expect(document.querySelector('fieldset')!.disabled).toBe(false);
  });

  it('明确清除密钥时停用需要认证的供应商', async () => {
    await render();
    const checkbox = [...document.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')].find((element) =>
      element.closest('label')!.textContent!.includes('清除已保存'),
    )!;
    await act(() => checkbox.click());
    await act(() => button('保存 AI 配置').click());
    expect(mocks.saveSettings.mock.calls[0][0]).toMatchObject({ enabled: false, clear_api_key: true });
  });

  it('加载失败禁止保存，重试后恢复', async () => {
    mocks.getSettings.mockRejectedValueOnce(new Error('AI 配置读取失败'));
    await render();
    expect(button('保存 AI 配置').disabled).toBe(true);
    expect(document.body.textContent).toContain('AI 配置读取失败');
    await act(() => button('重新加载 AI 配置').click());
    expect(button('保存 AI 配置').disabled).toBe(false);
    expect(mocks.saveSettings).not.toHaveBeenCalled();
  });

  it('保存失败保留输入并允许重试', async () => {
    mocks.saveSettings.mockRejectedValueOnce(new Error('保存失败，请重试'));
    await render();
    await input('ai_model', 'pending-model');
    await act(() => button('保存 AI 配置').click());
    expect(document.querySelector<HTMLInputElement>('input[name="ai_model"]')!.value).toBe('pending-model');
    expect(document.body.textContent).toContain('保存失败，请重试');
    await act(() => button('保存 AI 配置').click());
    expect(mocks.saveSettings).toHaveBeenCalledTimes(2);
  });
});

describe('AI 配置校验', () => {
  it('换地址不会隐式把旧密钥发给新服务', () => {
    const form = { ...aiSettingsFields(config), base_url: 'https://another.example.com/v1' };
    expect(() => aiSettingsInput(form, config, '', false)).toThrow('填写新 API Key');
    expect(aiSettingsInput(form, config, 'new-key', false).api_key).toBe('new-key');
    expect(aiSettingsInput({ ...form, enabled: false }, config, '', true).clear_api_key).toBe(true);
  });
  it('兼容本地无认证模型，其他供应商启用时要求密钥', () => {
    const saved = { ...config, api_key_set: false };
    const form = {
      ...aiSettingsFields(saved),
      provider: 'openai_compatible' as const,
      base_url: 'http://localhost:11434/v1',
    };
    expect(aiSettingsInput(form, saved, '', false).enabled).toBe(true);
    expect(() => aiSettingsInput(aiSettingsFields(saved), saved, '', false)).toThrow('API Key');
  });
  it('拒绝无效地址、温度和 token，允许私有搜索地址', () => {
    const form = aiSettingsFields(config);
    for (const searxng_url of [
      'file:///tmp/search',
      'https://name:secret@example.com',
      'https://example.com?key=secret',
    ]) {
      expect(() => aiSettingsInput({ ...form, searxng_url }, config, '', false)).toThrow('HTTP(S)');
    }
    for (const temperature of ['', '3', 'NaN'])
      expect(() => aiSettingsInput({ ...form, temperature }, config, '', false)).toThrow('温度');
    expect(() => aiSettingsInput({ ...form, max_output_tokens: '0.5' }, config, '', false)).toThrow('token');
    expect(
      aiSettingsInput({ ...form, searxng_url: 'http://192.168.1.20:8080/' }, config, '', false).searxng_url,
    ).toContain('192.168');
  });
});
