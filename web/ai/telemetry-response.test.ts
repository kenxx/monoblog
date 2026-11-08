import { afterEach, describe, expect, it } from 'vitest';
import { aiResponse } from './response.js';
import { completion, envelope, mockProvider, streamCompletion } from './test-support.js';
import { safeAiError } from './protocol.js';
import type { AiTelemetryEvent } from './telemetry.js';

describe('模型调用的汇总用量和失败遥测', () => {
  const services: Awaited<ReturnType<typeof mockProvider>>[] = [];
  afterEach(async () => {
    await Promise.all(services.splice(0).map((service) => service.close()));
  });

  async function invoke(input: unknown, signal = new AbortController().signal) {
    const events: AiTelemetryEvent[] = [];
    const response = await aiResponse(input, signal, (event) => events.push(event));
    return { text: await response.text(), events };
  }

  it.each(['generate', 'chat'] as const)('%s 成功时记录 SDK 用量和缓存/推理细项', async (mode) => {
    const usage = {
      prompt_tokens: 12,
      completion_tokens: 7,
      total_tokens: 19,
      prompt_tokens_details: { cached_tokens: 3 },
      completion_tokens_details: { reasoning_tokens: 2 },
    };
    const service = await mockProvider((_request, response) => {
      if (mode === 'generate') completion(response, '{"text":"模型建议"}', 'stop', usage);
      else streamCompletion(response, { content: '模型建议' }, 'stop', usage);
    });
    services.push(service);
    const input = mode === 'generate' ? envelope(service.baseUrl, mode) : envelope(service.baseUrl, mode);
    const result = await invoke(input);
    expect(result.text).toContain('模型建议');
    expect(result.events).toEqual([
      {
        event: 'usage',
        input_tokens: 12,
        output_tokens: 7,
        total_tokens: 19,
        cached_input_tokens: 3,
        reasoning_tokens: 2,
        tool_calls: 0,
        finish_reason: 'stop',
      },
    ]);
  });

  it.each(['generate', 'chat'] as const)('%s 提供商没有用量时不捏造 token 数', async (mode) => {
    const service = await mockProvider((_request, response) => {
      if (mode === 'generate') completion(response, '{"text":"无用量建议"}', 'stop', null);
      else streamCompletion(response, { content: '无用量建议' });
    });
    services.push(service);
    const input = mode === 'generate' ? envelope(service.baseUrl, mode) : envelope(service.baseUrl, mode);
    const result = await invoke(input);
    expect(result.text).toContain('无用量建议');
    expect(result.events).toEqual([{ event: 'usage', tool_calls: 0, finish_reason: 'stop' }]);
  });

  it.each(['generate', 'chat'] as const)('%s 的多步工具调用只记录一次全部步骤的汇总', async (mode) => {
    let calls = 0;
    const firstUsage = {
      prompt_tokens: 11,
      completion_tokens: 4,
      total_tokens: 15,
      prompt_tokens_details: { cached_tokens: 3 },
      completion_tokens_details: { reasoning_tokens: 1 },
    };
    const finalUsage = {
      prompt_tokens: 17,
      completion_tokens: 9,
      total_tokens: 26,
      prompt_tokens_details: { cached_tokens: 7 },
      completion_tokens_details: { reasoning_tokens: 2 },
    };
    const service = await mockProvider((request, response) => {
      if (request.url.startsWith('/search?')) {
        response.setHeader('Content-Type', 'application/json');
        response.end('{"results":[]}');
        return;
      }
      if (++calls === 1) {
        const tool = {
          id: 'search-1',
          type: 'function',
          function: { name: 'web_search', arguments: '{"query":"资料"}' },
        };
        if (mode === 'chat')
          streamCompletion(response, { tool_calls: [{ index: 0, ...tool }] }, 'tool_calls', firstUsage);
        else {
          response.setHeader('Content-Type', 'application/json');
          response.end(
            JSON.stringify({
              id: 'completion-test',
              object: 'chat.completion',
              created: 0,
              model: 'fixture-model',
              choices: [
                {
                  index: 0,
                  message: { role: 'assistant', content: null, tool_calls: [tool] },
                  finish_reason: 'tool_calls',
                },
              ],
              usage: firstUsage,
            }),
          );
        }
      } else if (mode === 'chat') streamCompletion(response, { content: '搜索后的建议' }, 'stop', finalUsage);
      else completion(response, '{"text":"搜索后的建议"}', 'stop', finalUsage);
    });
    services.push(service);
    const input = mode === 'generate' ? envelope(service.baseUrl, mode) : envelope(service.baseUrl, mode);
    input.config.searxng_url = service.baseUrl;
    const result = await invoke(input);
    expect(result.text).toContain('搜索后的建议');
    expect(service.requests.filter((request) => request.url.startsWith('/search?'))).toHaveLength(1);
    expect(result.events).toEqual([
      {
        event: 'usage',
        input_tokens: 28,
        output_tokens: 13,
        total_tokens: 41,
        cached_input_tokens: 10,
        reasoning_tokens: 3,
        tool_calls: 1,
        finish_reason: 'stop',
      },
    ]);
  });

  it.each([
    [401, 'authentication'],
    [403, 'authorization'],
    [429, 'rate_limit'],
    [503, 'upstream'],
  ] as const)('HTTP %i 保留安全状态分类，生成与聊天都不泄露诊断', async (status, kind) => {
    const service = await mockProvider((_request, response) => {
      response.writeHead(status, { 'Content-Type': 'application/json' });
      response.end(JSON.stringify({ error: { message: 'private-fixture-key provider secret', type: 'server_error' } }));
    });
    services.push(service);
    for (const mode of ['generate', 'chat'] as const) {
      const input = mode === 'generate' ? envelope(service.baseUrl, mode) : envelope(service.baseUrl, mode);
      const result = await invoke(input);
      expect(result.text).toContain(safeAiError);
      expect(result.text).not.toContain('private-fixture-key');
      expect(result.events).toEqual([{ event: 'error', kind, upstream_status: status }]);
    }
  });

  it('网络连接断开记录 network，不转发错误信息', async () => {
    const service = await mockProvider((_request, response) => response.destroy());
    services.push(service);
    const result = await invoke(envelope(service.baseUrl, 'generate'));
    expect(JSON.parse(result.text)).toEqual({ error: safeAiError });
    expect(result.events).toEqual([{ event: 'error', kind: 'network' }]);
  });

  it.each([
    ['private-fixture-key bad JSON', 'stop'],
    ['前半篇正文', 'length'],
    ['屏蔽内容', 'content_filter'],
  ])('无效或不完整生成仍保留已消耗用量并记录 output_validation：%s', async (text, finishReason) => {
    const service = await mockProvider((_request, response) => completion(response, text, finishReason));
    services.push(service);
    const input = envelope(service.baseUrl, 'generate');
    if (finishReason !== 'stop') input.request.action = 'polish';
    const result = await invoke(input);
    expect(JSON.parse(result.text)).toEqual({ error: safeAiError });
    expect(result.events).toHaveLength(2);
    expect(result.events[0]).toMatchObject({ event: 'usage', input_tokens: 10, output_tokens: 10, total_tokens: 20 });
    expect(result.events[1]).toEqual({ event: 'error', kind: 'output_validation' });
  });

  it('配置和请求校验分别记录 configuration 与 request_validation，均不调用提供商', async () => {
    const service = await mockProvider((_request, response) => completion(response, '{"text":"建议"}'));
    services.push(service);
    const input = envelope(service.baseUrl, 'generate');
    input.config.provider = 'openai';
    input.config.api_key = '';
    expect((await invoke(input)).events).toEqual([{ event: 'error', kind: 'configuration' }]);
    const chat = envelope(service.baseUrl, 'chat');
    expect((await invoke({ ...chat, request: { ...chat.request, messages: [] } })).events).toEqual([
      { event: 'error', kind: 'request_validation' },
    ]);
    expect(service.requests).toHaveLength(0);
  });

  it.each(['generate', 'chat'] as const)('%s 只有真实取消信号才记录 aborted', async (mode) => {
    let started: () => void = () => undefined;
    const requestStarted = new Promise<void>((resolve) => {
      started = resolve;
    });
    const service = await mockProvider(() => started());
    services.push(service);
    const input = mode === 'generate' ? envelope(service.baseUrl, mode) : envelope(service.baseUrl, mode);
    const controller = new AbortController();
    const result = invoke(input, controller.signal);
    await requestStarted;
    controller.abort();
    expect((await result).events).toEqual([{ event: 'error', kind: 'aborted' }]);
  });

  it.each(['generate', 'chat'] as const)('%s 的遥测接收器异常不会改变成功响应', async (mode) => {
    const service = await mockProvider((_request, response) => {
      if (mode === 'generate') completion(response, '{"text":"正常建议"}');
      else streamCompletion(response, { content: '正常建议' });
    });
    services.push(service);
    const input = mode === 'generate' ? envelope(service.baseUrl, mode) : envelope(service.baseUrl, mode);
    const response = await aiResponse(input, new AbortController().signal, () => {
      throw new Error('observer failure');
    });
    expect(await response.text()).toContain('正常建议');
  });
});
