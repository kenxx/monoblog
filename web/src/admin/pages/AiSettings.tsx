import { useEffect, useRef, useState } from 'react';
import { IconDeviceFloppy, IconRefresh } from '@tabler/icons-react';
import { aiApi, type AiProvider, type AiSettingsView } from '../api/ai';
import { Btn, Checkbox, ErrorText, Field, Input, Select } from '../components/ui';
import {
  aiProviders,
  aiSettingsFields,
  aiSettingsInput,
  initialAiSettings,
  type AiSettingsForm,
} from './ai-settings-form';

export function AiSettings() {
  const [config, setConfig] = useState<AiSettingsView | null>(null);
  const [form, setForm] = useState(initialAiSettings);
  const [apiKey, setApiKey] = useState('');
  const [clearKey, setClearKey] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [attempt, setAttempt] = useState(0);
  const mounted = useRef(false);
  const busy = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError('');
    aiApi
      .getSettings()
      .then((view) => {
        if (alive) {
          setConfig(view);
          setForm(aiSettingsFields(view));
        }
      })
      .catch((cause) => {
        if (alive) setError(cause instanceof Error ? cause.message : 'AI 配置加载失败');
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [attempt]);

  function change(patch: Partial<AiSettingsForm>) {
    setForm((current) => ({ ...current, ...patch }));
    setNotice('');
  }
  function providerChanged(provider: AiProvider) {
    change({ provider, base_url: '', model: '' });
    setApiKey('');
  }
  async function save() {
    if (busy.current || loading || !config) return;
    setError('');
    setNotice('');
    let input;
    try {
      input = aiSettingsInput(form, config, apiKey, clearKey);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'AI 配置无效');
      return;
    }
    busy.current = true;
    setSaving(true);
    try {
      const view = await aiApi.saveSettings(input);
      if (!mounted.current) return;
      setConfig(view);
      setForm(aiSettingsFields(view));
      setApiKey('');
      setClearKey(false);
      setNotice('AI 配置已保存，下次请求生效。');
    } catch (cause) {
      if (mounted.current) setError(cause instanceof Error ? cause.message : 'AI 配置保存失败');
    } finally {
      busy.current = false;
      if (mounted.current) setSaving(false);
    }
  }
  const disabled = loading || saving || !config;
  const selected = aiProviders.find((item) => item.value === form.provider)!;
  return (
    <section aria-labelledby="ai-settings-title" className="mt-6 rounded border border-neutral-200 bg-white p-4">
      <h2 id="ai-settings-title" className="mb-2 text-sm font-bold">
        AI 写作
      </h2>
      <p className="mb-3 text-xs text-neutral-500">
        统一用于标题润色、slug 生成、分类、标签、摘要、正文润色和写作聊天。保存后即时生效。
      </p>
      {loading && <p className="mb-3 text-sm text-neutral-500">加载 AI 配置中…</p>}
      <ErrorText message={error} />
      {!loading && !config && (
        <Btn icon={<IconRefresh size={16} />} onClick={() => setAttempt((value) => value + 1)}>
          重新加载 AI 配置
        </Btn>
      )}
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        <fieldset disabled={disabled} className="space-y-4">
          <Checkbox checked={form.enabled} onChange={(event) => change({ enabled: event.target.checked })}>
            启用 AI 写作
          </Checkbox>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="模型供应商">
              <Select value={form.provider} onChange={(event) => providerChanged(event.target.value as AiProvider)}>
                {aiProviders.map((provider) => (
                  <option key={provider.value} value={provider.value}>
                    {provider.label}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="模型 ID" hint="填写供应商提供的完整模型 ID。">
              <Input
                name="ai_model"
                value={form.model}
                placeholder="模型 ID"
                onChange={(event) => change({ model: event.target.value })}
              />
            </Field>
          </div>
          <Field
            label="模型接口地址"
            hint={
              form.provider === 'openai_compatible'
                ? '填写 OpenAI 兼容接口的 Base URL，通常以 /v1 结尾。'
                : '留空使用供应商默认接口；代理地址应包含 API 路径。'
            }
          >
            <Input
              name="ai_base_url"
              value={form.base_url}
              placeholder={selected.endpoint}
              onChange={(event) => change({ base_url: event.target.value })}
            />
          </Field>
          <Field
            label="API Key"
            hint={
              form.provider === 'openai_compatible'
                ? '自建服务不要求认证时可留空。密钥不会回显。'
                : '密钥不会回显。留空保留已保存的密钥。'
            }
          >
            <Input
              name="ai_api_key"
              type="password"
              autoComplete="new-password"
              disabled={clearKey}
              value={apiKey}
              placeholder={config?.api_key_set ? '已保存，留空保留' : '尚未保存'}
              onChange={(event) => {
                setApiKey(event.target.value);
                setNotice('');
              }}
            />
          </Field>
          <Checkbox
            checked={clearKey}
            disabled={!config?.api_key_set}
            onChange={(event) => {
              setClearKey(event.target.checked);
              setApiKey('');
              setNotice('');
              if (event.target.checked && form.provider !== 'openai_compatible') change({ enabled: false });
            }}
          >
            清除已保存的 API Key（保存后生效）
          </Checkbox>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="温度" hint="0–2；越低越稳定。部分模型使用自己的默认温度。">
              <Input
                name="ai_temperature"
                type="number"
                min={0}
                max={2}
                step={0.1}
                value={form.temperature}
                onChange={(event) => change({ temperature: event.target.value })}
              />
            </Field>
            <Field label="最大输出 token">
              <Input
                name="ai_max_output_tokens"
                type="number"
                min={1}
                max={32768}
                step={1}
                value={form.max_output_tokens}
                onChange={(event) => change({ max_output_tokens: event.target.value })}
              />
            </Field>
          </div>
          <Field
            label="SearXNG 工具地址"
            hint="可选。填写实例地址或 /search 地址；实例需开启 JSON 搜索接口，聊天模型需支持工具调用。"
          >
            <Input
              name="ai_searxng_url"
              value={form.searxng_url}
              placeholder="https://search.example.com"
              onChange={(event) => change({ searxng_url: event.target.value })}
            />
          </Field>
          <div className="flex flex-wrap items-center gap-2">
            <Btn type="submit" variant="primary" icon={<IconDeviceFloppy size={16} />} disabled={disabled}>
              {saving ? '保存 AI 配置中…' : '保存 AI 配置'}
            </Btn>
            {notice && (
              <span role="status" className="text-sm text-green-700">
                {notice}
              </span>
            )}
          </div>
        </fieldset>
      </form>
    </section>
  );
}
