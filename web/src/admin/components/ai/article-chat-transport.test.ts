import { afterEach, describe, expect, it, vi } from 'vitest';
import type { UIMessage } from 'ai';
import { setUnauthorizedHandler } from '../../api/request';
import { createArticleChatTransport } from './article-chat-transport';

const user: UIMessage = { id: 'u1', role: 'user', parts: [{ type: 'text', text: '帮我梳理结构' }] };
const assistant: UIMessage = { id: 'a1', role: 'assistant', parts: [{ type: 'text', text: '旧回复' }] };
function streamResponse() {
  return new Response('data: {"type":"start","messageId":"a1"}\n\ndata: {"type":"finish"}\n\ndata: [DONE]\n\n', {
    headers: { 'Content-Type': 'text/event-stream', 'x-vercel-ai-ui-message-stream': 'v1' },
  });
}
afterEach(() => {
  vi.unstubAllGlobals();
  setUnauthorizedHandler(null);
});

describe('写作聊天真实 AI SDK transport', () => {
  it('每次发送获取最新草稿，只提交协议接受的context/messages并沿用登录会话', async () => {
    const fetch = vi.fn().mockImplementation(async () => streamResponse());
    vi.stubGlobal('fetch', fetch);
    let context = { title: '第一次', content_md: '第一版', summary: '摘要', category: '技术', tags: ['Rust'] };
    const transport = createArticleChatTransport(() => context);
    const controller = new AbortController();
    const send = () =>
      transport.sendMessages({
        chatId: 'local-chat',
        trigger: 'submit-message',
        messages: [user],
        abortSignal: controller.signal,
        messageId: undefined,
        body: { irrelevant: true },
      });
    await send();
    context = { ...context, title: '发送前修改', content_md: '最新正文', tags: ['新标签'] };
    await send();
    expect(fetch).toHaveBeenCalledTimes(2);
    const [url, init] = fetch.mock.calls[1] as [string, RequestInit];
    expect(url).toBe('/api/admin/ai/chat');
    expect(init.credentials).toBe('include');
    expect(init.signal).toBe(controller.signal);
    expect(JSON.parse(init.body as string)).toEqual({ context, messages: [user] });
  });

  it('重新回复移除被替换的assistant消息，历史结尾保留用户问题', async () => {
    const fetch = vi.fn().mockImplementation(async () => streamResponse());
    vi.stubGlobal('fetch', fetch);
    const transport = createArticleChatTransport(() => ({ title: '', content_md: '正文', summary: '' }));
    await transport.sendMessages({
      chatId: 'local-chat',
      trigger: 'regenerate-message',
      messages: [user, assistant],
      messageId: assistant.id,
      abortSignal: undefined,
    });
    const body = JSON.parse(fetch.mock.calls[0][1].body as string);
    expect(body.messages).toEqual([user]);
    expect(Object.keys(body).sort()).toEqual(['context', 'messages']);
  });

  it('401走共享重新认证处理并保留服务端错误说明', async () => {
    const unauthorized = vi.fn();
    setUnauthorizedHandler(unauthorized);
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('{"error":"请重新登录"}', { status: 401 })));
    const transport = createArticleChatTransport(() => ({ title: '', content_md: '', summary: '' }));
    await expect(
      transport.sendMessages({
        chatId: 'test',
        trigger: 'submit-message',
        messages: [user],
        messageId: undefined,
        abortSignal: undefined,
      }),
    ).rejects.toThrow('请重新登录');
    expect(unauthorized).toHaveBeenCalledTimes(1);
  });
});
