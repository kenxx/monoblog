import { once } from 'node:events';
import { aiResponse, errorResponse } from './response.js';
import { maxInputBytes } from './protocol.js';
import { errorTelemetry, telemetryLine, telemetryObserver, type AiErrorKind } from './telemetry.js';

globalThis.AI_SDK_LOG_WARNINGS = false;

// 每次调用启动独立进程，密钥只经 stdin 进入内存，不进入参数、环境或日志。
const controller = new AbortController();
const abort = () => {
  controller.abort();
  // stdin 尚未关闭时也能结束读取，防止等待一个永远不会完成的请求。
  if (!process.stdin.readableEnded) process.stdin.destroy();
};
process.once('SIGTERM', abort);
process.once('SIGINT', abort);
const timeout = setTimeout(abort, 120000);
let mode: unknown;
let phase: AiErrorKind = 'request_validation';
const report = telemetryObserver((event) => {
  process.stderr.write(telemetryLine(event));
});

async function run(): Promise<void> {
  const chunks: Buffer[] = [];
  let bytes = 0;
  for await (const chunk of process.stdin) {
    if (controller.signal.aborted) throw new Error('请求已取消');
    const value = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    bytes += value.byteLength;
    if (bytes > maxInputBytes) throw new Error('请求过大');
    chunks.push(value);
  }
  const input: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  if (typeof input === 'object' && input !== null && 'mode' in input) mode = input.mode;
  phase = 'internal';
  const response = await aiResponse(input, controller.signal, report);
  if (!response.body) throw new Error('响应为空');
  const reader = response.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!process.stdout.write(value)) await once(process.stdout, 'drain');
  }
}

try {
  await run();
} catch (error) {
  report(errorTelemetry(error, controller.signal.aborted, phase));
  // SDK 流中产生的错误由安全 onError 转成 SSE；启动/输入错误也使用同一消息。
  process.stdout.write(await errorResponse(mode).text());
} finally {
  clearTimeout(timeout);
  process.removeListener('SIGTERM', abort);
  process.removeListener('SIGINT', abort);
}
