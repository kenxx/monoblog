import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { once } from 'node:events';
import type { AiEnvelope } from './protocol.js';

export type CapturedRequest = {
  url: string;
  headers: IncomingMessage['headers'];
  body: Record<string, unknown>;
};

export async function mockProvider(handler: (request: CapturedRequest, response: ServerResponse) => void) {
  const requests: CapturedRequest[] = [];
  const server = createServer(async (incoming, response) => {
    const chunks: Buffer[] = [];
    for await (const chunk of incoming) chunks.push(Buffer.from(chunk));
    const raw = Buffer.concat(chunks).toString('utf8');
    const request = { url: incoming.url ?? '/', headers: incoming.headers, body: raw ? JSON.parse(raw) : {} };
    requests.push(request);
    handler(request, response);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('测试服务没有端口');
  return {
    baseUrl: `http://127.0.0.1:${address.port}`,
    requests,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.closeAllConnections();
        server.close((error) => (error ? reject(error) : resolve()));
      }),
  };
}

export function completion(
  response: ServerResponse,
  text: string,
  finishReason = 'stop',
  usage: Record<string, unknown> | null = { prompt_tokens: 10, completion_tokens: 10, total_tokens: 20 },
): void {
  response.setHeader('Content-Type', 'application/json');
  response.end(
    JSON.stringify({
      id: 'completion-test',
      object: 'chat.completion',
      created: 0,
      model: 'fixture-model',
      choices: [{ index: 0, message: { role: 'assistant', content: text }, finish_reason: finishReason }],
      ...(usage === null ? {} : { usage }),
    }),
  );
}

export function streamCompletion(
  response: ServerResponse,
  delta: Record<string, unknown>,
  finishReason = 'stop',
  usage?: Record<string, unknown>,
): void {
  response.setHeader('Content-Type', 'text/event-stream');
  const chunk = (content: Record<string, unknown>, finish: string | null) =>
    JSON.stringify({
      id: 'completion-test',
      object: 'chat.completion.chunk',
      created: 0,
      model: 'fixture-model',
      choices: [{ index: 0, delta: content, finish_reason: finish }],
      ...(finish !== null && usage ? { usage } : {}),
    });
  response.write(`data: ${chunk({ role: 'assistant', ...delta }, null)}\n\n`);
  response.write(`data: ${chunk({}, finishReason)}\n\n`);
  response.end('data: [DONE]\n\n');
}

export function envelope(baseUrl: string, mode: 'generate'): Extract<AiEnvelope, { mode: 'generate' }>;
export function envelope(baseUrl: string, mode: 'chat'): Extract<AiEnvelope, { mode: 'chat' }>;
export function envelope(baseUrl: string, mode: 'generate' | 'chat'): AiEnvelope {
  const common = {
    config: {
      enabled: true,
      provider: 'openai_compatible' as const,
      base_url: `${baseUrl}/v1`,
      model: 'fixture-model',
      api_key: 'private-fixture-key',
      temperature: 0.7,
      max_output_tokens: 4096,
      searxng_url: '',
    },
    categories: [{ name: '技术', description: '技术文章' }],
    tags: [{ name: 'Rust' }],
  };
  const context = {
    title: '标题',
    content_md: '# 测试正文\n\n待润色的句子。',
    summary: '',
    category: '技术',
    tags: ['Rust'],
  };
  return mode === 'generate'
    ? { mode, ...common, request: { action: 'title', context, tag_count: 5 } }
    : {
        mode,
        ...common,
        request: {
          context,
          messages: [{ id: 'user-1', role: 'user', parts: [{ type: 'text', text: '帮我改写开头。' }] }],
        },
      };
}
