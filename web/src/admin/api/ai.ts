/** AI 配置和文章建议使用独立私有接口；密钥读取仅返回保存状态。 */
import { request } from './request';

export type AiProvider = 'openai' | 'anthropic' | 'deepseek' | 'openai_compatible' | 'openrouter';

export interface AiSettingsView {
  enabled: boolean;
  provider: AiProvider;
  base_url: string;
  model: string;
  temperature: number;
  max_output_tokens: number;
  searxng_url: string;
  api_key_set: boolean;
}

export interface AiSettingsInput extends Omit<AiSettingsView, 'api_key_set'> {
  /** 留空保留已有密钥；更换供应商或地址时需填写新密钥或明确清除。 */
  api_key?: string;
  clear_api_key: boolean;
}

export type AiAction = 'title' | 'slug' | 'category' | 'tags' | 'summary' | 'polish';
export interface AiContext {
  title: string;
  content_md: string;
  summary: string;
  category?: string;
  tags?: string[];
}
export interface AiGenerateInput {
  action: AiAction;
  context: AiContext;
  tag_count?: number;
}
export interface AiGenerateResult {
  action: AiAction;
  text?: string;
  category?: string;
  tags?: string[];
}

export const aiApi = {
  getSettings: () => request<AiSettingsView>('/admin/ai/settings'),
  saveSettings: (input: AiSettingsInput) =>
    request<AiSettingsView>('/admin/ai/settings', {
      method: 'PUT',
      body: JSON.stringify(input),
    }),
  generate: (input: AiGenerateInput, signal?: AbortSignal) =>
    request<AiGenerateResult>('/admin/ai/generate', {
      method: 'POST',
      body: JSON.stringify(input),
      signal,
    }),
};
