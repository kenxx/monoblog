import type { AiProvider, AiSettingsInput, AiSettingsView } from '../api/ai';

export const aiProviders: { value: AiProvider; label: string; endpoint: string }[] = [
  { value: 'openai', label: 'OpenAI', endpoint: 'https://api.openai.com/v1' },
  { value: 'anthropic', label: 'Anthropic', endpoint: 'https://api.anthropic.com/v1' },
  { value: 'deepseek', label: 'DeepSeek', endpoint: 'https://api.deepseek.com' },
  { value: 'openai_compatible', label: 'OpenAI Compatible', endpoint: 'https://your-model.example.com/v1' },
  { value: 'openrouter', label: 'OpenRouter', endpoint: 'https://openrouter.ai/api/v1' },
];

export type AiSettingsForm = Omit<
  AiSettingsInput,
  'api_key' | 'clear_api_key' | 'temperature' | 'max_output_tokens'
> & {
  temperature: string;
  max_output_tokens: string;
};
export const initialAiSettings: AiSettingsForm = {
  enabled: false,
  provider: 'openai',
  base_url: '',
  model: '',
  temperature: '0.7',
  max_output_tokens: '4096',
  searxng_url: '',
};
export function aiSettingsFields(view: AiSettingsView): AiSettingsForm {
  return {
    enabled: view.enabled,
    provider: view.provider,
    base_url: view.base_url,
    model: view.model,
    temperature: String(view.temperature),
    max_output_tokens: String(view.max_output_tokens),
    searxng_url: view.searxng_url,
  };
}
function validEndpoint(value: string, name: string) {
  if (!value) return;
  try {
    const url = new URL(value);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash)
      throw new Error();
  } catch {
    throw new Error(`${name}必须是 HTTP(S) 地址，且不能包含账号、查询参数或片段`);
  }
}
export function aiSettingsInput(
  form: AiSettingsForm,
  saved: AiSettingsView,
  apiKey: string,
  clearKey: boolean,
): AiSettingsInput {
  const input: AiSettingsInput = {
    ...form,
    model: form.model.trim(),
    base_url: form.base_url.trim(),
    searxng_url: form.searxng_url.trim(),
    temperature: Number(form.temperature),
    max_output_tokens: Number(form.max_output_tokens),
    clear_api_key: clearKey,
    ...(apiKey.trim() && !clearKey ? { api_key: apiKey.trim() } : {}),
  };
  validEndpoint(input.base_url, '模型接口');
  validEndpoint(input.searxng_url, 'SearXNG');
  if (
    !form.temperature.trim() ||
    !Number.isFinite(input.temperature) ||
    input.temperature < 0 ||
    input.temperature > 2
  ) {
    throw new Error('温度必须是 0 到 2 之间的数字');
  }
  if (
    !Number.isSafeInteger(input.max_output_tokens) ||
    input.max_output_tokens < 1 ||
    input.max_output_tokens > 32768
  ) {
    throw new Error('最大输出 token 必须是 1 到 32768 的整数');
  }
  const changedEndpoint = input.provider !== saved.provider || input.base_url !== saved.base_url;
  if (saved.api_key_set && changedEndpoint && !input.api_key && !clearKey) {
    throw new Error('更换供应商或接口地址时，请填写新 API Key 或勾选清除已有密钥');
  }
  if (input.enabled) {
    if (!input.model) throw new Error('启用 AI 时必须填写模型 ID');
    if (input.provider === 'openai_compatible' && !input.base_url)
      throw new Error('OpenAI Compatible 必须填写接口地址');
    if (
      input.provider !== 'openai_compatible' &&
      !input.api_key &&
      (!saved.api_key_set || clearKey || changedEndpoint)
    ) {
      throw new Error('启用此供应商时必须填写 API Key');
    }
  }
  return input;
}
