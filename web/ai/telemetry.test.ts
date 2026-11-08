import { APICallError, type LanguageModelUsage } from 'ai';
import { describe, expect, it } from 'vitest';
import {
  errorTelemetry,
  telemetryLine,
  telemetryObserver,
  usageTelemetry,
  type AiTelemetryEvent,
} from './telemetry.js';

function usage(): LanguageModelUsage {
  return {
    inputTokens: undefined,
    outputTokens: undefined,
    totalTokens: undefined,
    inputTokenDetails: { noCacheTokens: undefined, cacheReadTokens: undefined, cacheWriteTokens: undefined },
    outputTokenDetails: { textTokens: undefined, reasoningTokens: undefined },
  };
}

describe('私有 AI 遥测的字段与保密边界', () => {
  it('只保留安全整数，未知用量不填零，真实零工具调用仍可记录', () => {
    const source = {
      ...usage(),
      inputTokens: NaN,
      outputTokens: -1,
      totalTokens: Infinity,
      inputTokenDetails: { noCacheTokens: 2, cacheReadTokens: 0.5, cacheWriteTokens: 3 },
      outputTokenDetails: { textTokens: 4, reasoningTokens: Number.MAX_SAFE_INTEGER + 1 },
      raw: { secret: 'private-fixture-key', model: 'private-model' },
    };
    expect(usageTelemetry(source, 'unknown-provider-reason', 0)).toEqual({ event: 'usage', tool_calls: 0 });
    expect(usageTelemetry(usage(), undefined, NaN)).toEqual({ event: 'usage' });
    expect(usageTelemetry({ ...usage(), inputTokens: 0, outputTokens: 12, totalTokens: 12 }, 'stop', 2)).toEqual({
      event: 'usage',
      input_tokens: 0,
      output_tokens: 12,
      total_tokens: 12,
      tool_calls: 2,
      finish_reason: 'stop',
    });
  });

  it('HTTP 失败只投影状态与固定分类，不带上游错误正文', () => {
    for (const [status, kind] of [
      [401, 'authentication'],
      [403, 'authorization'],
      [429, 'rate_limit'],
      [502, 'upstream'],
      [400, 'upstream'],
    ] as const) {
      const error = new APICallError({
        message: 'private-fixture-key message',
        url: 'https://private.example',
        requestBodyValues: { prompt: 'private prompt' },
        responseBody: 'private response',
        statusCode: status,
      });
      expect(errorTelemetry({ cause: error }, false)).toEqual({ event: 'error', kind, upstream_status: status });
    }
  });

  it('网络错误按安全 code 分类；错误名称不会伪造取消状态', () => {
    const network = new Error('private-fixture-key', { cause: { code: 'ECONNREFUSED' } });
    expect(errorTelemetry(network, false, 'upstream')).toEqual({ event: 'error', kind: 'network' });
    const unmarked = new Error('private-fixture-key');
    unmarked.name = 'AbortError';
    expect(errorTelemetry(unmarked, false, 'upstream')).toEqual({ event: 'error', kind: 'upstream' });
    expect(errorTelemetry(unmarked, true, 'upstream')).toEqual({ event: 'error', kind: 'aborted' });
    expect(errorTelemetry(unmarked, false, 'aborted')).toEqual({ event: 'error', kind: 'internal' });
  });

  it('异常对象的 getter 或循环 cause 不能破坏安全分类', () => {
    const cyclic: { cause?: unknown } = {};
    cyclic.cause = cyclic;
    expect(errorTelemetry(cyclic, false, 'upstream')).toEqual({ event: 'error', kind: 'upstream' });
    const hostile = {
      get code() {
        throw new Error('private-fixture-key');
      },
    };
    expect(errorTelemetry(hostile, false, 'upstream')).toEqual({ event: 'error', kind: 'upstream' });
  });

  it('NDJSON 重建白名单字段，忽略外部额外字段和不合法值', () => {
    const unsafe = {
      event: 'usage',
      input_tokens: 10,
      output_tokens: -5,
      total_tokens: Infinity,
      tool_calls: 1,
      finish_reason: 'private-fixture-key',
      model: 'private-model',
      prompt: 'private prompt',
    };
    const line = telemetryLine(unsafe as unknown as AiTelemetryEvent);
    expect(JSON.parse(line)).toEqual({ event: 'usage', input_tokens: 10, tool_calls: 1 });
    const invalid = {
      event: 'error',
      kind: 'private-fixture-key',
      upstream_status: 999,
      message: 'private-message',
      stack: 'private-stack',
      responseBody: 'private-body',
    };
    expect(JSON.parse(telemetryLine(invalid as unknown as AiTelemetryEvent))).toEqual({
      event: 'error',
      kind: 'internal',
    });
    const maximum = telemetryLine({
      event: 'usage',
      input_tokens: Number.MAX_SAFE_INTEGER,
      output_tokens: Number.MAX_SAFE_INTEGER,
      total_tokens: Number.MAX_SAFE_INTEGER,
      cached_input_tokens: Number.MAX_SAFE_INTEGER,
      reasoning_tokens: Number.MAX_SAFE_INTEGER,
      tool_calls: Number.MAX_SAFE_INTEGER,
      finish_reason: 'tool-calls',
    });
    expect(Buffer.byteLength(maximum)).toBeLessThanOrEqual(1024);
    expect(maximum.endsWith('\n')).toBe(true);
    expect(maximum.trim().split('\n')).toHaveLength(1);
  });

  it('每次调用最多记录一条汇总与一条错误，观察器异常不影响调用方', () => {
    const events: AiTelemetryEvent[] = [];
    const report = telemetryObserver((event) => {
      events.push(event);
      throw new Error('private-fixture-key');
    });
    expect(() => {
      report({ event: 'usage', input_tokens: 10 });
      report({ event: 'usage', input_tokens: 20 });
      report({ event: 'error', kind: 'network' });
      report({ event: 'error', kind: 'internal' });
    }).not.toThrow();
    expect(events).toEqual([
      { event: 'usage', input_tokens: 10 },
      { event: 'error', kind: 'network' },
    ]);
    expect(() => telemetryObserver()({ event: 'error', kind: 'internal' })).not.toThrow();
  });
});
