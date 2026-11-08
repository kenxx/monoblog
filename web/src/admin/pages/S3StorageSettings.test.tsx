// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { StorageConfigDto, StorageConfigInput } from '../api/client';
import { S3StorageSettings } from './S3StorageSettings';
import { SettingsPage } from './Settings';

const EMPTY_CONFIG: StorageConfigDto = {
  enabled: false,
  bucket: '',
  region: 'us-east-1',
  endpoint: '',
  public_base: '',
  sync_site: false,
  access_key_set: false,
  secret_key_set: false,
  source: 'none',
};
let config: StorageConfigDto;
let root: ReturnType<typeof createRoot>;
const fetchMock = vi.fn<typeof fetch>();
function response(value: unknown, status = 200) {
  return new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } });
}
async function serve(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const path = String(input);
  if (path === '/api/admin/storage') {
    if (init?.method === 'PUT') {
      const value = JSON.parse(init.body as string) as StorageConfigInput;
      config = {
        enabled: value.enabled,
        bucket: value.bucket,
        region: value.region,
        endpoint: value.endpoint,
        public_base: value.public_base,
        sync_site: value.sync_site,
        access_key_set: !value.clear_credentials && (config.access_key_set || !!value.access_key),
        secret_key_set: !value.clear_credentials && (config.secret_key_set || !!value.secret_key),
        source: 'database',
      };
    }
    return response(config);
  }
  if (path === '/api/admin/settings')
    return response(init?.method === 'PUT' ? { ok: true } : { site_title: '测试站点' });
  if (path === '/api/admin/builds') return response({ builds: [] });
  if (path === '/api/admin/build') return response({ ok: true, duration_ms: 100, pages: 6, warnings: 0, log: '' });
  throw new Error(`Unexpected request: ${path}`);
}

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  config = { ...EMPTY_CONFIG };
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById('root')!);
  fetchMock.mockReset().mockImplementation(serve);
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(async () => {
  await act(() => root.unmount());
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function render(settingsPage = false) {
  await act(() => root.render(settingsPage ? <SettingsPage /> : <S3StorageSettings />));
}
function input(name: string) {
  return document.querySelector<HTMLInputElement>(`input[name="${name}"]`)!;
}
function button(label: string) {
  return Array.from(document.querySelectorAll('button')).find((item) => item.textContent === label)!;
}
async function click(label: string) {
  await act(() => button(label).click());
}
async function change(name: string, value: string) {
  await act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input(name), value);
    input(name).dispatchEvent(new Event('input', { bubbles: true }));
  });
}
async function check(name: string) {
  await act(() => input(name).click());
}
function storageWrites() {
  return fetchMock.mock.calls.filter(([path, init]) => String(path) === '/api/admin/storage' && init?.method === 'PUT');
}
function lastPayload(): StorageConfigInput {
  return JSON.parse(storageWrites().at(-1)![1]!.body as string) as StorageConfigInput;
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  return {
    promise: new Promise<T>((done, fail) => {
      resolve = done;
      reject = fail;
    }),
    resolve: (value: T) => resolve(value),
    reject: (reason: unknown) => reject(reason),
  };
}

describe('文件存储设置', () => {
  it('配置加载失败时禁用表单，重新加载成功后才能保存，避免覆盖未知配置', async () => {
    fetchMock.mockRejectedValueOnce(new Error('读取配置失败'));
    await render();
    expect(document.body.textContent).toContain('读取配置失败');
    expect(input('bucket').closest('fieldset')!.disabled).toBe(true);
    expect(button('保存 S3 配置').disabled).toBe(true);
    await click('保存 S3 配置');
    expect(storageWrites()).toHaveLength(0);
    config = { ...EMPTY_CONFIG, bucket: 'existing-bucket', source: 'database' };
    await click('重新加载 S3 配置');
    expect(input('bucket').value).toBe('existing-bucket');
    expect(input('bucket').closest('fieldset')!.disabled).toBe(false);
    await click('保存 S3 配置');
    expect(lastPayload().bucket).toBe('existing-bucket');
  });

  it('默认使用本地存储，网站同步须显式开启，已保存凭证只显示状态', async () => {
    config = { ...EMPTY_CONFIG, access_key_set: true, secret_key_set: true, source: 'environment' };
    await render();
    expect(input('enabled').checked).toBe(false);
    expect(input('sync_site').checked).toBe(false);
    expect(input('region').value).toBe('us-east-1');
    expect(document.body.textContent).toContain('本地 data 目录');
    expect(document.body.textContent).toContain('当前使用旧环境配置，保存后使用后台配置');
    for (const name of ['access_key', 'secret_key']) {
      expect(input(name).type).toBe('password');
      expect(input(name).value).toBe('');
      expect(input(name).placeholder).toBe('已保存，留空保留');
    }
  });

  it('通过独立接口保存完整配置与新凭证，成功后清空密钥输入且不触发发布', async () => {
    await render();
    await check('enabled');
    await check('sync_site');
    await change('bucket', ' blog-assets ');
    await change('region', ' eu-west-1 ');
    await change('endpoint', ' https://s3.example.test ');
    await change('public_base', ' https://cdn.example.test ');
    await change('access_key', ' test-access ');
    await change('secret_key', ' test-secret ');
    await click('保存 S3 配置');
    expect(lastPayload()).toEqual({
      enabled: true,
      bucket: 'blog-assets',
      region: 'eu-west-1',
      endpoint: 'https://s3.example.test',
      public_base: 'https://cdn.example.test',
      sync_site: true,
      access_key: 'test-access',
      secret_key: 'test-secret',
      clear_credentials: false,
    });
    expect(storageWrites()[0][1]!.credentials).toBe('include');
    expect(input('access_key').value).toBe('');
    expect(input('secret_key').value).toBe('');
    expect(input('secret_key').placeholder).toBe('已保存，留空保留');
    expect(document.body.innerHTML).not.toContain('test-secret');
    expect(document.body.textContent).toContain('S3 配置已保存');
    expect(fetchMock.mock.calls.some(([path]) => String(path) === '/api/admin/build')).toBe(false);
  });

  it('空白凭证省略而保留现有密钥，清空Region恢复默认，修改字段清除旧保存反馈', async () => {
    config = { ...EMPTY_CONFIG, access_key_set: true, secret_key_set: true, source: 'database' };
    await render();
    await change('access_key', '  ');
    await change('secret_key', ' \t ');
    await change('region', '');
    await click('保存 S3 配置');
    expect(lastPayload()).not.toHaveProperty('access_key');
    expect(lastPayload()).not.toHaveProperty('secret_key');
    expect(lastPayload().region).toBe('us-east-1');
    expect(input('secret_key').placeholder).toBe('已保存，留空保留');
    await change('bucket', 'edited-bucket');
    expect(document.body.textContent).not.toContain('S3 配置已保存');
  });

  it('显式清除会停用S3、取消网站同步且不提交新密钥，成功后更新密钥状态', async () => {
    config = {
      ...EMPTY_CONFIG,
      enabled: true,
      sync_site: true,
      bucket: 'bucket',
      access_key_set: true,
      secret_key_set: true,
      source: 'database',
    };
    await render();
    await change('access_key', 'replacement');
    await check('clear_credentials');
    expect(input('enabled').checked).toBe(false);
    expect(input('sync_site').checked).toBe(false);
    expect(input('enabled').disabled).toBe(true);
    expect(input('access_key').disabled).toBe(true);
    expect(input('access_key').value).toBe('');
    await click('保存 S3 配置');
    expect(lastPayload()).toEqual(
      expect.objectContaining({ enabled: false, sync_site: false, clear_credentials: true }),
    );
    expect(lastPayload()).not.toHaveProperty('access_key');
    expect(lastPayload()).not.toHaveProperty('secret_key');
    expect(input('clear_credentials').checked).toBe(false);
    expect(input('clear_credentials').disabled).toBe(true);
    expect(input('secret_key').placeholder).toBe('尚未保存');
    expect(document.body.textContent).toContain('密钥已清除，S3 已停用');
  });

  it('停用S3切回本地时取消网站同步并保留凭证，避免提交无效配置', async () => {
    config = {
      ...EMPTY_CONFIG,
      enabled: true,
      sync_site: true,
      bucket: 'bucket',
      access_key_set: true,
      secret_key_set: true,
      source: 'database',
    };
    await render();
    await check('enabled');
    expect(input('sync_site').checked).toBe(false);
    expect(input('sync_site').disabled).toBe(true);
    await click('保存 S3 配置');
    expect(lastPayload()).toEqual(
      expect.objectContaining({ enabled: false, sync_site: false, clear_credentials: false }),
    );
    expect(lastPayload()).not.toHaveProperty('secret_key');
    expect(input('secret_key').placeholder).toBe('已保存，留空保留');
  });

  it('延迟保存防同轮双击并禁用表单，失败保留输入可以修改后重试', async () => {
    await render();
    await change('bucket', 'first-bucket');
    await change('secret_key', 'retry-secret');
    const pending = deferred<Response>();
    fetchMock.mockReturnValueOnce(pending.promise);
    const submit = button('保存 S3 配置');
    await act(() => {
      submit.click();
      submit.click();
    });
    expect(storageWrites()).toHaveLength(1);
    expect(submit.disabled).toBe(true);
    expect(input('bucket').closest('fieldset')!.disabled).toBe(true);
    await act(() => pending.reject(new Error('暂时无法保存')));
    expect(document.body.textContent).toContain('暂时无法保存');
    expect(input('bucket').value).toBe('first-bucket');
    expect(input('secret_key').value).toBe('retry-secret');
    expect(submit.disabled).toBe(false);
    await change('bucket', 'retry-bucket');
    await click('保存 S3 配置');
    expect(storageWrites()).toHaveLength(2);
    expect(lastPayload()).toEqual(expect.objectContaining({ bucket: 'retry-bucket', secret_key: 'retry-secret' }));
    expect(input('secret_key').value).toBe('');
    expect(document.body.textContent).not.toContain('暂时无法保存');
  });

  it('站点设置加载失败不阻塞独立文件存储配置', async () => {
    fetchMock.mockImplementation((path, init) =>
      String(path) === '/api/admin/settings' ? Promise.reject(new Error('站点设置加载失败')) : serve(path, init),
    );
    await render(true);
    expect(document.body.textContent).toContain('站点设置加载失败');
    expect(button('保存 S3 配置').disabled).toBe(false);
    await change('bucket', 'storage-only');
    await click('保存 S3 配置');
    expect(lastPayload().bucket).toBe('storage-only');
  });

  it('文件存储保存失败不会覆盖站点保存反馈或已有的网站发布结果', async () => {
    await render(true);
    await click('保存设置');
    await click('更新网站');
    fetchMock.mockResolvedValueOnce(response({ error: 'S3 配置无效' }, 400));
    await click('保存 S3 配置');
    expect(document.body.textContent).toContain('S3 配置无效');
    expect(document.body.textContent).toContain('已保存，更新网站后生效');
    expect(document.body.textContent).toContain('页面：6');
    expect(fetchMock.mock.calls.filter(([path]) => String(path) === '/api/admin/build')).toHaveLength(1);
  });
});
