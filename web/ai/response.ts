import { convertToModelMessages, generateText, stepCountIs, streamText, type UIMessage } from 'ai';
import { writingModel } from './model.js';
import { envelopeSchema, safeAiError } from './protocol.js';
import { searchTools } from './search.js';
import { draftContext, generationPrompt, generationResult, writingSystem } from './writing.js';
import {
  errorTelemetry,
  telemetryObserver,
  usageTelemetry,
  type AiErrorKind,
  type AiTelemetryObserver,
} from './telemetry.js';

export function errorResponse(mode: unknown): Response {
  if (mode === 'chat') {
    return new Response(`data: ${JSON.stringify({ type: 'error', errorText: safeAiError })}\n\ndata: [DONE]\n\n`, {
      headers: { 'Content-Type': 'text/event-stream', 'x-vercel-ai-ui-message-stream': 'v1' },
    });
  }
  return Response.json({ error: safeAiError });
}

export async function aiResponse(
  input: unknown,
  abortSignal: AbortSignal,
  observer?: AiTelemetryObserver,
): Promise<Response> {
  const mode = typeof input === 'object' && input !== null && 'mode' in input ? input.mode : undefined;
  const report = telemetryObserver(observer);
  const failure = (error: unknown, fallback: AiErrorKind) =>
    report(errorTelemetry(error, abortSignal.aborted, fallback));
  let phase: AiErrorKind = 'configuration';
  try {
    const parsed = envelopeSchema.safeParse(input);
    if (!parsed.success) {
      failure(
        parsed.error,
        parsed.error.issues.some((issue) => issue.path[0] === 'config') ? 'configuration' : 'request_validation',
      );
      return errorResponse(mode);
    }
    const envelope = parsed.data;
    const options = {
      model: writingModel(envelope.config),
      temperature: envelope.config.temperature,
      maxOutputTokens: envelope.config.max_output_tokens,
      tools: searchTools(envelope.config.searxng_url, abortSignal),
      stopWhen: stepCountIs(4),
      maxRetries: 0,
      abortSignal,
    };
    phase = 'upstream';
    if (envelope.mode === 'generate') {
      const result = await generateText({ ...options, system: writingSystem, prompt: generationPrompt(envelope) });
      report(
        usageTelemetry(
          result.totalUsage,
          result.finishReason,
          result.steps.reduce((total, step) => total + step.toolCalls.length, 0),
        ),
      );
      phase = 'output_validation';
      if (['length', 'content-filter', 'error'].includes(result.finishReason)) {
        throw new Error('模型未完整生成内容');
      }
      return Response.json(generationResult(envelope, result.text));
    }
    phase = 'request_validation';
    const history: UIMessage[] = envelope.request.messages.flatMap((message) => {
      // 仅传递正文历史；重建消息阻止客户端控制系统消息、工具结果和 provider metadata。
      const parts = message.parts.flatMap((part) =>
        part.type === 'text' ? [{ type: 'text' as const, text: part.text }] : [],
      );
      return parts.length ? [{ id: message.id, role: message.role, parts }] : [];
    });
    if (!history.length || history.at(-1)?.role !== 'user') throw new Error('请提供用户消息');
    const messages = await convertToModelMessages(history);
    phase = 'upstream';
    const result = streamText({
      ...options,
      system: `${writingSystem}\n\n${draftContext(envelope.request.context)}`,
      messages,
      onError: ({ error }) => failure(error, 'upstream'),
      onAbort: () => {
        if (abortSignal.aborted) failure(undefined, 'aborted');
      },
      onFinish: ({ totalUsage, finishReason, steps }) => {
        report(
          usageTelemetry(
            totalUsage,
            finishReason,
            steps.reduce((total, step) => total + step.toolCalls.length, 0),
          ),
        );
        if (finishReason === 'error') failure(undefined, 'upstream');
      },
    });
    return result.toUIMessageStreamResponse({
      sendReasoning: false,
      sendSources: false,
      onError: () => safeAiError,
    });
  } catch (error) {
    failure(error, phase);
    return errorResponse(mode);
  }
}
