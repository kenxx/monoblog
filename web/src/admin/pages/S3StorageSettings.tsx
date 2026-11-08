import { useEffect, useRef, useState } from 'react';
import { adminApi } from '../api/client';
import type { StorageConfigDto, StorageConfigInput } from '../api/client';
import { IconDeviceFloppy, IconRefresh } from '@tabler/icons-react';
import { Btn, Checkbox, ErrorText, Field, Input } from '../components/ui';

type StorageFields = Pick<StorageConfigDto, 'enabled' | 'bucket' | 'region' | 'endpoint' | 'public_base' | 'sync_site'>;

const EMPTY_FIELDS: StorageFields = {
  enabled: false,
  bucket: '',
  region: 'us-east-1',
  endpoint: '',
  public_base: '',
  sync_site: false,
};

function fields(config: StorageConfigDto): StorageFields {
  return {
    enabled: config.enabled,
    bucket: config.bucket,
    region: config.region || 'us-east-1',
    endpoint: config.endpoint,
    public_base: config.public_base,
    sync_site: config.sync_site,
  };
}

/** 凭证只写入，不从接口读回；保存配置不执行上传或网站发布。 */
export function S3StorageSettings() {
  const [config, setConfig] = useState<StorageConfigDto | null>(null);
  const [form, setForm] = useState(EMPTY_FIELDS);
  const [accessKey, setAccessKey] = useState('');
  const [secretKey, setSecretKey] = useState('');
  const [clearCredentials, setClearCredentials] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState('');
  const busyRef = useRef(false);
  const mountedRef = useRef(false);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError('');
    adminApi
      .getStorage()
      .then((value) => {
        if (!alive) return;
        setConfig(value);
        setForm(fields(value));
      })
      .catch((err) => {
        if (alive) setError(err instanceof Error ? err.message : 'S3 配置加载失败');
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [attempt]);

  function change(patch: Partial<StorageFields>) {
    setForm((current) => ({
      ...current,
      ...patch,
      ...(patch.enabled === false ? { sync_site: false } : {}),
    }));
    setSaved('');
  }

  function chooseClear(value: boolean) {
    setClearCredentials(value);
    setSaved('');
    if (value) {
      setForm((current) => ({ ...current, enabled: false, sync_site: false }));
      setAccessKey('');
      setSecretKey('');
    }
  }

  async function save() {
    if (busyRef.current || loading || !config) return;
    busyRef.current = true;
    setSaving(true);
    setError('');
    setSaved('');
    const input: StorageConfigInput = {
      enabled: clearCredentials ? false : form.enabled,
      bucket: form.bucket.trim(),
      region: form.region.trim() || 'us-east-1',
      endpoint: form.endpoint.trim(),
      public_base: form.public_base.trim(),
      sync_site: clearCredentials ? false : form.sync_site,
      clear_credentials: clearCredentials,
    };
    if (!clearCredentials && accessKey.trim()) input.access_key = accessKey.trim();
    if (!clearCredentials && secretKey.trim()) input.secret_key = secretKey.trim();
    try {
      const value = await adminApi.saveStorage(input);
      if (!mountedRef.current) return;
      setConfig(value);
      setForm(fields(value));
      setAccessKey('');
      setSecretKey('');
      setClearCredentials(false);
      setSaved(clearCredentials ? '密钥已清除，S3 已停用。' : 'S3 配置已保存。');
    } catch (err) {
      if (mountedRef.current) setError(err instanceof Error ? err.message : 'S3 配置保存失败，请重试');
    } finally {
      busyRef.current = false;
      if (mountedRef.current) setSaving(false);
    }
  }

  const disabled = loading || saving || !config;
  return (
    <section aria-labelledby="s3-settings-title" className="mt-6 rounded border border-neutral-200 bg-white p-4">
      <h2 id="s3-settings-title" className="mb-2 text-sm font-bold">
        S3 对象存储
      </h2>
      <p className="mb-3 text-xs text-neutral-500">
        文件存储默认使用本地 data 目录，启用 S3 后使用对象存储。本地上传单个文件最大 50 MiB。
        保存配置不会上传文件或同步网站，后续上传立即使用新配置，无需重启。
      </p>
      {config?.source === 'environment' && (
        <p className="mb-3 text-xs text-neutral-500">当前使用旧环境配置，保存后使用后台配置。</p>
      )}
      {loading && <p className="mb-3 text-sm text-neutral-500">加载 S3 配置中…</p>}
      <ErrorText message={error} />
      {!loading && !config && (
        <Btn icon={<IconRefresh size={16} />} onClick={() => setAttempt((value) => value + 1)}>
          重新加载 S3 配置
        </Btn>
      )}
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        <fieldset disabled={disabled} className="space-y-4">
          <Checkbox
            name="enabled"
            checked={form.enabled}
            disabled={clearCredentials}
            onChange={(e) => change({ enabled: e.target.checked })}
          >
            启用 S3 对象存储
          </Checkbox>
          <Field label="Bucket">
            <Input name="bucket" value={form.bucket} onChange={(e) => change({ bucket: e.target.value })} />
          </Field>
          <Field label="Region">
            <Input name="region" value={form.region} onChange={(e) => change({ region: e.target.value })} />
          </Field>
          <Field label="Endpoint（留空使用 AWS）">
            <Input
              name="endpoint"
              value={form.endpoint}
              onChange={(e) => change({ endpoint: e.target.value })}
              placeholder="https://s3.example.com"
            />
          </Field>
          <Field label="公开访问地址（留空自动生成）">
            <Input
              name="public_base"
              value={form.public_base}
              onChange={(e) => change({ public_base: e.target.value })}
              placeholder="https://cdn.example.com"
            />
          </Field>
          <Field label="Access Key">
            <Input
              name="access_key"
              type="password"
              autoComplete="new-password"
              value={accessKey}
              disabled={clearCredentials}
              placeholder={config?.access_key_set ? '已保存，留空保留' : '尚未保存'}
              onChange={(e) => {
                setAccessKey(e.target.value);
                setSaved('');
              }}
            />
          </Field>
          <Field label="Secret Key">
            <Input
              name="secret_key"
              type="password"
              autoComplete="new-password"
              value={secretKey}
              disabled={clearCredentials}
              placeholder={config?.secret_key_set ? '已保存，留空保留' : '尚未保存'}
              onChange={(e) => {
                setSecretKey(e.target.value);
                setSaved('');
              }}
            />
          </Field>
          <p className="text-xs text-neutral-500">凭证不会显示原值。留空保留已有凭证，填写新值则替换对应凭证。</p>
          <Checkbox
            name="clear_credentials"
            checked={clearCredentials}
            disabled={!config?.access_key_set && !config?.secret_key_set}
            onChange={(e) => chooseClear(e.target.checked)}
          >
            清除已保存的密钥并停用 S3（保存后生效）
          </Checkbox>
          <Checkbox
            name="sync_site"
            checked={form.sync_site}
            disabled={clearCredentials || !form.enabled}
            onChange={(e) => change({ sync_site: e.target.checked })}
          >
            同时同步网站到 S3
          </Checkbox>
          <p className="text-xs text-neutral-500">
            开启后，下次发布网站时将公开页面和资源同步到 Bucket 的 site/ 前缀。 网站同步需服务器安装 AWS CLI；图片直传
            S3 不需要。 直接上传图片需要 Bucket 的 CORS 允许当前站点的 PUT 请求和 Content-Type 请求头。
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <Btn type="submit" variant="primary" icon={<IconDeviceFloppy size={16} />} disabled={disabled}>
              {saving ? '保存 S3 配置中…' : '保存 S3 配置'}
            </Btn>
            {saved && (
              <span role="status" className="text-sm text-green-600">
                {saved}
              </span>
            )}
          </div>
        </fieldset>
      </form>
    </section>
  );
}
