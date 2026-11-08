import { z } from 'zod';

export const safeAiError = 'AI 服务暂时不可用，请检查模型配置后重试。';
export const maxInputBytes = 1024 * 1024;

const name = z.string().trim().min(1).max(100);
const existingName = z.string().trim().min(1);
const httpUrl = z
  .string()
  .trim()
  .max(2048)
  .refine((value) => {
    if (!value) return true;
    try {
      const url = new URL(value);
      return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password && !url.search && !url.hash;
    } catch {
      return false;
    }
  }, '地址必须是有效的 HTTP 或 HTTPS URL');

const configSchema = z
  .object({
    enabled: z.boolean(),
    provider: z.enum(['openai', 'anthropic', 'deepseek', 'openai_compatible', 'openrouter']),
    base_url: httpUrl.default(''),
    model: z.string().trim().min(1).max(200),
    api_key: z.string().max(4096).default(''),
    temperature: z.number().min(0).max(2).default(0.7),
    max_output_tokens: z.number().int().min(1).max(32768).default(4096),
    searxng_url: httpUrl.default(''),
  })
  .superRefine((config, context) => {
    if (!config.enabled) context.addIssue({ code: 'custom', message: 'AI 未启用' });
    if (config.provider !== 'openai_compatible' && !config.api_key.trim()) {
      context.addIssue({ code: 'custom', message: '请配置 API 密钥' });
    }
    if (config.provider === 'openai_compatible' && !config.base_url) {
      context.addIssue({ code: 'custom', message: '请配置兼容服务地址' });
    }
  });

export const contextSchema = z
  .object({
    title: z.string().max(200),
    content_md: z.string().max(262144),
    summary: z.string().max(4000).default(''),
    category: z.string().max(100).optional(),
    tags: z.array(name).max(100).optional(),
  })
  .strict();

export const generationSchema = z
  .object({
    action: z.enum(['title', 'slug', 'category', 'tags', 'summary', 'polish']),
    context: contextSchema,
    tag_count: z.number().int().min(1).max(10).default(5),
  })
  .strict();

// UI 历史中的工具结果只用于显示，不能作为客户端提供的工具执行结果送给模型。
const displayPartSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('text'), text: z.string().max(262144) }).passthrough(),
  z.object({ type: z.literal('reasoning'), text: z.string().max(262144) }).passthrough(),
  z.object({ type: z.literal('step-start') }).passthrough(),
  z
    .object({
      type: z.literal('tool-web_search'),
      toolCallId: z.string().max(200),
      state: z.enum(['input-streaming', 'input-available', 'output-available', 'output-error']),
    })
    .passthrough(),
  z
    .object({
      type: z.literal('dynamic-tool'),
      toolName: z.literal('web_search'),
      toolCallId: z.string().max(200),
      state: z.enum(['input-streaming', 'input-available', 'output-available', 'output-error']),
    })
    .passthrough(),
]);

const chatSchema = z
  .object({
    context: contextSchema,
    messages: z
      .array(
        z
          .object({
            id: z.string().min(1).max(200),
            role: z.enum(['user', 'assistant']),
            parts: z.array(displayPartSchema).min(1).max(100),
          })
          .passthrough(),
      )
      .min(1)
      .max(80),
  })
  .strict();

const sharedEnvelope = {
  config: configSchema,
  categories: z
    .array(z.object({ name: existingName, description: z.string().optional() }).passthrough())
    .max(1000)
    .default([]),
  tags: z
    .array(z.object({ name: existingName }).passthrough())
    .max(1000)
    .default([]),
};

export const envelopeSchema = z.discriminatedUnion('mode', [
  z.object({ mode: z.literal('generate'), ...sharedEnvelope, request: generationSchema }).strict(),
  z.object({ mode: z.literal('chat'), ...sharedEnvelope, request: chatSchema }).strict(),
]);

export type AiConfig = z.infer<typeof configSchema>;
export type WritingContext = z.infer<typeof contextSchema>;
export type GenerationRequest = z.infer<typeof generationSchema>;
export type AiEnvelope = z.infer<typeof envelopeSchema>;
export type GenerationResult = {
  action: GenerationRequest['action'];
  text?: string;
  category?: string;
  tags?: string[];
};
