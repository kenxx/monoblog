import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';
import { completion, envelope, mockProvider, streamCompletion } from './test-support.js';
import { safeAiError } from './protocol.js';

describe('预编译 AI worker 的进程协议', () => {
  const directory = mkdtempSync(join(tmpdir(), 'monoblog-ai-worker-'));
  const services: Awaited<ReturnType<typeof mockProvider>>[] = [];
  beforeAll(async () => {
    await build({
      configFile: fileURLToPath(new URL('../vite.ai.config.ts', import.meta.url)),
      logLevel: 'silent',
      build: { outDir: directory },
    });
  });
  afterEach(async () => {
    await Promise.all(services.splice(0).map((service) => service.close()));
  });
  afterAll(() => rmSync(directory, { recursive: true, force: true }));

  function worker(input: string) {
    const child = spawn(process.execPath, [join(directory, 'worker.mjs')], {
      stdio: ['pipe', 'pipe', 'pipe'],
      env: { PATH: process.env.PATH },
    });
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8').on('data', (value: string) => {
      stdout += value;
    });
    child.stderr.setEncoding('utf8').on('data', (value: string) => {
      stderr += value;
    });
    child.stdin.end(input);
    const completion = new Promise<{ stdout: string; stderr: string; code: number | null }>((resolve, reject) => {
      const timeout = setTimeout(() => {
        child.kill('SIGKILL');
        reject(new Error('worker 未及时退出'));
      }, 5000);
      child.once('error', (error) => {
        clearTimeout(timeout);
        reject(error);
      });
      child.once('close', (code) => {
        clearTimeout(timeout);
        resolve({ stdout, stderr, code });
      });
    });
    return { child, completion };
  }

  function telemetry(stderr: string) {
    const lines = stderr.trim().split('\n');
    expect(lines.length).toBeLessThanOrEqual(2);
    for (const line of lines) expect(Buffer.byteLength(line)).toBeLessThanOrEqual(1024);
    for (const secret of [
      'private-fixture-key',
      'fixture-model',
      '127.0.0.1',
      'provider secret',
      '进程标题',
      '进程回复',
      '待润色',
    ]) {
      expect(stderr).not.toContain(secret);
    }
    return lines.map((line) => JSON.parse(line));
  }

  it('只通过 stdin 读取配置，并输出单个 JSON，运行时无需 node_modules', async () => {
    const service = await mockProvider((_request, response) => completion(response, '{"text":"进程标题"}'));
    services.push(service);
    const process = worker(JSON.stringify(envelope(service.baseUrl, 'generate')));
    expect(process.child.spawnargs).not.toContain('private-fixture-key');
    const result = await process.completion;
    expect(JSON.parse(result.stdout)).toEqual({ action: 'title', text: '进程标题' });
    expect(telemetry(result.stderr)).toEqual([
      {
        event: 'usage',
        input_tokens: 10,
        output_tokens: 10,
        total_tokens: 20,
        cached_input_tokens: 0,
        reasoning_tokens: 0,
        tool_calls: 0,
        finish_reason: 'stop',
      },
    ]);
    expect(result.code).toBe(0);
  });

  it('聊天通过 stdout 转发 UI SSE，输入错误无堆栈或秘密日志', async () => {
    const service = await mockProvider((_request, response) => streamCompletion(response, { content: '进程回复。' }));
    services.push(service);
    const result = await worker(JSON.stringify(envelope(service.baseUrl, 'chat'))).completion;
    expect(result.stdout).toContain('"type":"text-delta"');
    expect(result.stdout).toContain('进程回复');
    expect(telemetry(result.stderr)).toEqual([{ event: 'usage', tool_calls: 0, finish_reason: 'stop' }]);
    const invalid = await worker('{"private-fixture-key":').completion;
    expect(JSON.parse(invalid.stdout)).toEqual({ error: safeAiError });
    expect(telemetry(invalid.stderr)).toEqual([{ event: 'error', kind: 'request_validation' }]);
  });

  it('提供商失败仅记录 HTTP 分类，模型输出无效时仍记录用量', async () => {
    const failed = await mockProvider((_request, response) => {
      response.writeHead(401, { 'Content-Type': 'application/json' });
      response.end(JSON.stringify({ error: { message: 'private-fixture-key provider secret', type: 'auth_error' } }));
    });
    services.push(failed);
    for (const mode of ['generate', 'chat'] as const) {
      const input = mode === 'generate' ? envelope(failed.baseUrl, mode) : envelope(failed.baseUrl, mode);
      const result = await worker(JSON.stringify(input)).completion;
      expect(result.stdout).toContain(safeAiError);
      expect(result.stdout).not.toContain('private-fixture-key');
      expect(telemetry(result.stderr)).toEqual([{ event: 'error', kind: 'authentication', upstream_status: 401 }]);
    }
    const invalid = await mockProvider((_request, response) =>
      completion(response, 'private-fixture-key provider secret'),
    );
    services.push(invalid);
    const result = await worker(JSON.stringify(envelope(invalid.baseUrl, 'generate'))).completion;
    expect(JSON.parse(result.stdout)).toEqual({ error: safeAiError });
    expect(telemetry(result.stderr)).toEqual([
      {
        event: 'usage',
        input_tokens: 10,
        output_tokens: 10,
        total_tokens: 20,
        cached_input_tokens: 0,
        reasoning_tokens: 0,
        tool_calls: 0,
        finish_reason: 'stop',
      },
      { event: 'error', kind: 'output_validation' },
    ]);
  });

  it('SIGTERM 取消正在等待的模型请求并结束 worker', async () => {
    let started: () => void = () => undefined;
    const requestStarted = new Promise<void>((resolve) => {
      started = resolve;
    });
    const service = await mockProvider(() => started());
    services.push(service);
    const process = worker(JSON.stringify(envelope(service.baseUrl, 'generate')));
    await requestStarted;
    process.child.kill('SIGTERM');
    const result = await process.completion;
    expect(JSON.parse(result.stdout)).toEqual({ error: safeAiError });
    expect(telemetry(result.stderr)).toEqual([{ event: 'error', kind: 'aborted' }]);
    expect(result.code).toBe(0);
  });
});
