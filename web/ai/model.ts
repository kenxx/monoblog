import { createAnthropic } from '@ai-sdk/anthropic';
import { createDeepSeek } from '@ai-sdk/deepseek';
import { createOpenAI } from '@ai-sdk/openai';
import { createOpenAICompatible } from '@ai-sdk/openai-compatible';
import { createOpenRouter } from '@openrouter/ai-sdk-provider';
import type { LanguageModel } from 'ai';
import type { AiConfig } from './protocol.js';

export function writingModel(config: AiConfig): LanguageModel {
  const options = { apiKey: config.api_key, baseURL: config.base_url || undefined };
  switch (config.provider) {
    // Chat Completions 保持与常见 OpenAI 代理的兼容，也支持服务端搜索工具。
    case 'openai':
      return createOpenAI(options).chat(config.model);
    case 'anthropic':
      return createAnthropic(options)(config.model);
    case 'deepseek':
      return createDeepSeek(options)(config.model);
    case 'openrouter':
      return createOpenRouter(options)(config.model);
    case 'openai_compatible':
      return createOpenAICompatible({
        name: 'monoblog-compatible',
        apiKey: options.apiKey,
        baseURL: config.base_url.replace(/\/$/, ''),
      })(config.model);
  }
}
