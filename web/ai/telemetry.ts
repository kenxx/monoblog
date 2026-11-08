import {
  APICallError,
  InvalidResponseDataError,
  LoadAPIKeyError,
  LoadSettingError,
  NoSuchModelError,
  NoSuchProviderReferenceError,
  type LanguageModelUsage,
} from 'ai';

export const errorKinds = [
  'configuration',
  'request_validation',
  'authentication',
  'authorization',
  'rate_limit',
  'upstream',
  'network',
  'output_validation',
  'aborted',
  'internal',
] as const;
export type AiErrorKind = (typeof errorKinds)[number];
const finishReasons = ['stop', 'length', 'content-filter', 'tool-calls', 'error', 'other'] as const;
type FinishReason = (typeof finishReasons)[number];

type UsageEvent = {
  event: 'usage';
  input_tokens?: number;
  output_tokens?: number;
  total_tokens?: number;
  cached_input_tokens?: number;
  reasoning_tokens?: number;
  finish_reason?: FinishReason;
  tool_calls?: number;
};
type ErrorEvent = { event: 'error'; kind: AiErrorKind; upstream_status?: number };
export type AiTelemetryEvent = UsageEvent | ErrorEvent;
export type AiTelemetryObserver = (event: AiTelemetryEvent) => void;
const countFields = [
  'input_tokens',
  'output_tokens',
  'total_tokens',
  'cached_input_tokens',
  'reasoning_tokens',
  'tool_calls',
] as const;

function count(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : undefined;
}

/** Project only fixed fields; unknown provider usage and diagnostic strings never cross this boundary. */
export function usageTelemetry(usage: LanguageModelUsage, finishReason: unknown, toolCalls: number): UsageEvent {
  const event: UsageEvent = { event: 'usage' };
  const values = {
    input_tokens: usage.inputTokens,
    output_tokens: usage.outputTokens,
    total_tokens: usage.totalTokens,
    cached_input_tokens: usage.inputTokenDetails?.cacheReadTokens,
    reasoning_tokens: usage.outputTokenDetails?.reasoningTokens,
    tool_calls: toolCalls,
  };
  for (const field of countFields) {
    const value = count(values[field]);
    if (value !== undefined) event[field] = value;
  }
  if (finishReasons.includes(finishReason as FinishReason)) event.finish_reason = finishReason as FinishReason;
  return event;
}

const networkCodes = new Set([
  'ECONNREFUSED',
  'ECONNRESET',
  'ENOTFOUND',
  'EAI_AGAIN',
  'ETIMEDOUT',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'UND_ERR_CONNECT_TIMEOUT',
  'UND_ERR_SOCKET',
]);

export function errorTelemetry(error: unknown, aborted: boolean, fallback: AiErrorKind = 'internal'): ErrorEvent {
  // An error called AbortError is insufficient: cancellation must come from the actual request signal.
  if (aborted) return { event: 'error', kind: 'aborted' };
  const seen = new Set<unknown>();
  try {
    for (let candidate = error, depth = 0; candidate && depth < 4 && !seen.has(candidate); depth++) {
      seen.add(candidate);
      if (APICallError.isInstance(candidate)) {
        const status = count(candidate.statusCode);
        if (status !== undefined && status >= 100 && status <= 599) {
          const kind =
            status === 401
              ? 'authentication'
              : status === 403
                ? 'authorization'
                : status === 429
                  ? 'rate_limit'
                  : 'upstream';
          return { event: 'error', kind, upstream_status: status };
        }
        return { event: 'error', kind: 'network' };
      }
      if (
        LoadAPIKeyError.isInstance(candidate) ||
        LoadSettingError.isInstance(candidate) ||
        NoSuchModelError.isInstance(candidate) ||
        NoSuchProviderReferenceError.isInstance(candidate)
      ) {
        return { event: 'error', kind: 'configuration' };
      }
      if (InvalidResponseDataError.isInstance(candidate)) return { event: 'error', kind: 'output_validation' };
      if (typeof candidate !== 'object') break;
      const record = candidate as { cause?: unknown; code?: unknown };
      if (typeof record.code === 'string' && networkCodes.has(record.code)) return { event: 'error', kind: 'network' };
      candidate = record.cause;
    }
  } catch {
    /* Even unusual provider error objects must not break the response or expose diagnostics. */
  }
  return { event: 'error', kind: fallback === 'aborted' ? 'internal' : fallback };
}

/** Each invocation reports at most one aggregate usage and one terminal error. */
export function telemetryObserver(observer?: AiTelemetryObserver): AiTelemetryObserver {
  const emitted = new Set<'usage' | 'error'>();
  return (event) => {
    if (emitted.has(event.event)) return;
    emitted.add(event.event);
    try {
      observer?.(event);
    } catch {
      /* Private telemetry must never change the public response. */
    }
  };
}

/** stderr is a bounded NDJSON protocol, never a generic logger. */
export function telemetryLine(event: AiTelemetryEvent): string {
  let safe: AiTelemetryEvent;
  if (event.event === 'usage') {
    const usage: UsageEvent = { event: 'usage' };
    for (const field of countFields) {
      const value = count(event[field]);
      if (value !== undefined) usage[field] = value;
    }
    if (finishReasons.includes(event.finish_reason as FinishReason)) usage.finish_reason = event.finish_reason;
    safe = usage;
  } else {
    const status = count(event.upstream_status);
    safe = { event: 'error', kind: errorKinds.includes(event.kind) ? event.kind : 'internal' };
    if (status !== undefined && status >= 100 && status <= 599) safe.upstream_status = status;
  }
  const line = `${JSON.stringify(safe)}\n`;
  return Buffer.byteLength(line, 'utf8') <= 1024 ? line : '';
}
