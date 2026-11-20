// @vitest-environment jsdom
import { act, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ArticleForm } from '../../lib/article-form';
import { Btn, Textarea } from '../ui';
import { ArticleAiChat } from './ArticleAiChat';

const form: ArticleForm = {
  title: '当前标题',
  slug: 'slug',
  categoryId: '',
  tagIds: [],
  summary: '摘要',
  commentsEnabled: true,
  isPage: false,
  navOrder: 0,
  coverUrl: '',
  content: '<metadata>\n# 备注\ncategory: 待保存分类\ntags: 新标签\n</metadata>\n正文',
};
let root: ReturnType<typeof createRoot>;
let fetchMock: ReturnType<typeof vi.fn>;
function reply(text: string) {
  const chunks = [
    { type: 'start', messageId: 'answer' },
    { type: 'text-start', id: 'part' },
    { type: 'text-delta', id: 'part', delta: text },
    { type: 'text-end', id: 'part' },
    { type: 'finish' },
  ];
  return new Response(chunks.map((chunk) => `data: ${JSON.stringify(chunk)}\n\n`).join('') + 'data: [DONE]\n\n', {
    headers: { 'Content-Type': 'text/event-stream', 'x-vercel-ai-ui-message-stream': 'v1' },
  });
}
function Harness() {
  const [article, setArticle] = useState(0);
  const [current, setCurrent] = useState(form);
  return (
    <MemoryRouter>
      <Btn onClick={() => setCurrent({ ...current, title: '新标题', content: '最新正文' })}>更新文章</Btn>
      <Btn
        onClick={() => {
          setArticle((id) => id + 1);
          setCurrent({ ...form, title: '第二篇文章', content: '第二篇正文' });
        }}
      >
        切换文章
      </Btn>
      <Textarea
        aria-label="当前文章正文"
        value={current.content}
        onChange={(event) => setCurrent({ ...current, content: event.target.value })}
      />
      <ArticleAiChat key={article} form={current} updateForm={() => {}} categories={[]} allTags={[]} disabled={false} />
    </MemoryRouter>
  );
}
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  document.body.innerHTML = '<div id="root"></div>';
  document.body.style.overflow = '';
  root = createRoot(document.getElementById('root')!);
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => setTimeout(() => callback(0), 0));
  vi.stubGlobal('cancelAnimationFrame', clearTimeout);
  HTMLElement.prototype.scrollTo = vi.fn();
  HTMLElement.prototype.scrollIntoView = vi.fn();
  fetchMock = vi.fn().mockImplementation(async (url: string) =>
    url.includes('/settings')
      ? new Response(JSON.stringify({ enabled: true, model: 'test-model' }), {
          headers: { 'Content-Type': 'application/json' },
        })
      : reply('这是一条回复'),
  );
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(async () => {
  await act(() => root.unmount());
  vi.unstubAllGlobals();
});
type ChatConfiguration = 'ready' | 'missing' | 'error';
async function render(configuration: ChatConfiguration = 'ready') {
  await act(() => root.render(<Harness />));
  await openChat(configuration);
}
function chatPanel() {
  return document.querySelector<HTMLElement>('[role="region"]')!;
}
async function click(label: string) {
  const button = [...document.querySelectorAll('button')].find(
    (item) => item.textContent === label || item.getAttribute('aria-label') === label,
  )!;
  await act(async () => {
    button.click();
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}
async function settledChat(configuration: ChatConfiguration = 'ready') {
  await vi.waitFor(
    async () => {
      await act(async () => {});
      const input = document.querySelector<HTMLTextAreaElement>('[aria-label="向 AI 提问"]');
      expect(input).toBeInstanceOf(HTMLTextAreaElement);
      expect(chatPanel().hidden).toBe(false);
      expect(chatPanel().textContent).not.toContain('正在读取 AI 设置…');
      expect(input!.disabled).toBe(configuration !== 'ready');
      if (configuration === 'missing') expect(chatPanel().querySelector('a[href="/settings"]')).not.toBeNull();
      if (configuration === 'error') expect(chatPanel().textContent).toContain('重试读取设置');
    },
    { timeout: 4000 },
  );
}
async function openChat(configuration: ChatConfiguration = 'ready') {
  await click('展开 AI 写作聊天');
  await settledChat(configuration);
}
async function send(text: string) {
  const input = document.querySelector<HTMLTextAreaElement>('[aria-label="向 AI 提问"]')!;
  await type(input, text);
  await click('发送');
}
async function type(input: HTMLTextAreaElement, text: string) {
  await act(() => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(input, text);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

describe('写作聊天', () => {
  it('真实runtime发送最新文章上下文，收起重开保留记录，回复不自动修改正文', async () => {
    await render();
    await send('一起改进这篇文章');
    expect(document.body.textContent).toContain('这是一条回复');
    const first = fetchMock.mock.calls.find(([url]) => url.endsWith('/chat'))!;
    expect(JSON.parse(first[1].body).context).toEqual({
      title: '当前标题',
      content_md: '正文',
      summary: '摘要',
      category: '待保存分类',
      tags: ['新标签'],
    });
    await click('收起 AI 写作聊天');
    expect(chatPanel().hidden).toBe(true);
    await click('更新文章');
    await openChat();
    expect(document.body.textContent).toContain('这是一条回复');
    await send('再看现在的正文');
    const last = fetchMock.mock.calls.filter(([url]) => url.endsWith('/chat')).at(-1)!;
    expect(JSON.parse(last[1].body).context).toMatchObject({ title: '新标题', content_md: '最新正文' });
    expect(JSON.parse(last[1].body).messages).toHaveLength(3);
  });

  it('收起不中止回复或清除输入，可继续写作，展开后看到完成的回复', async () => {
    let signal!: AbortSignal;
    let finish!: (response: Response) => void;
    fetchMock.mockImplementation(async (url: string, init: RequestInit) => {
      if (url.endsWith('/settings')) return new Response('{"enabled":true,"model":"test"}');
      signal = init.signal!;
      return new Promise<Response>((resolve) => {
        finish = resolve;
      });
    });
    await render();
    await send('等待回复');
    expect(document.body.textContent).toContain('停止回复');
    const composer = document.querySelector<HTMLTextAreaElement>('[aria-label="向 AI 提问"]')!;
    await type(composer, '下一条还没发送');
    const panel = chatPanel();
    await click('收起 AI 写作聊天');
    expect(panel.hidden).toBe(true);
    expect(panel.hasAttribute('inert')).toBe(true);
    expect(signal.aborted).toBe(false);
    const writing = document.querySelector<HTMLTextAreaElement>('[aria-label="当前文章正文"]')!;
    await act(() => writing.focus());
    await type(writing, '边等回复边继续写作');
    await act(async () => {
      finish(reply('收起时完成的回复'));
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(signal.aborted).toBe(false);
    expect(document.activeElement).toBe(writing);
    expect(writing.value).toBe('边等回复边继续写作');
    await openChat();
    expect(chatPanel()).toBe(panel);
    expect(document.body.textContent).toContain('收起时完成的回复');
    expect(document.querySelector<HTMLTextAreaElement>('[aria-label="向 AI 提问"]')!.disabled).toBe(false);
    expect(composer.value).toBe('下一条还没发送');
    expect(fetchMock.mock.calls.filter(([url]) => url.endsWith('/settings'))).toHaveLength(2);
  });

  it('只有停止回复或卸载取消在途请求', async () => {
    const signals: AbortSignal[] = [];
    fetchMock.mockImplementation(async (url: string, init: RequestInit) => {
      if (url.endsWith('/settings')) return new Response('{"enabled":true,"model":"test"}');
      const signal = init.signal!;
      signals.push(signal);
      return new Promise<Response>((_resolve, reject) =>
        signal.addEventListener('abort', () => reject(new DOMException('cancel', 'AbortError'))),
      );
    });
    await render();
    await send('等待回复');
    const escape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    await act(() => document.querySelector<HTMLTextAreaElement>('[aria-label="向 AI 提问"]')!.dispatchEvent(escape));
    expect(signals[0].aborted).toBe(false);
    await click('停止回复');
    expect(signals[0].aborted).toBe(true);
    await send('第二条问题');
    expect(signals[1].aborted).toBe(false);
    await act(() => root.render(<p>离开文章</p>));
    expect(signals[1].aborted).toBe(true);
  });

  it('切换文章卸载旧 runtime、取消在途回复，并重置输入与聊天历史', async () => {
    await render();
    await send('第一篇文章的已完成问题');
    expect(document.body.textContent).toContain('这是一条回复');
    let signal!: AbortSignal;
    fetchMock.mockImplementation(async (url: string, init: RequestInit) => {
      if (url.endsWith('/settings')) return new Response('{"enabled":true,"model":"test"}');
      signal = init.signal!;
      return new Promise<Response>((_resolve, reject) =>
        signal.addEventListener('abort', () => reject(new DOMException('cancel', 'AbortError'))),
      );
    });
    await send('第一篇文章的在途问题');
    const composer = document.querySelector<HTMLTextAreaElement>('[aria-label="向 AI 提问"]')!;
    await type(composer, '第一篇未发送的草稿');
    const previousPanel = chatPanel();
    await click('切换文章');
    expect(signal.aborted).toBe(true);
    expect(previousPanel.isConnected).toBe(false);
    expect(composer.isConnected).toBe(false);
    expect(document.querySelector('[role="region"]')).toBeNull();
    expect(document.body.textContent).not.toContain('这是一条回复');
    fetchMock.mockImplementation(async (url: string) =>
      url.endsWith('/settings') ? new Response('{"enabled":true,"model":"test"}') : reply('第二篇文章的回复'),
    );
    await openChat();
    expect(document.querySelector<HTMLTextAreaElement>('[aria-label="向 AI 提问"]')!.value).toBe('');
    expect(document.body.textContent).not.toContain('第一篇文章');
    await send('只讨论第二篇');
    const latest = fetchMock.mock.calls.filter(([url]) => url.endsWith('/chat')).at(-1)!;
    const request = JSON.parse(latest[1].body);
    expect(request.context).toMatchObject({ title: '第二篇文章', content_md: '第二篇正文' });
    expect(request.messages).toHaveLength(1);
    expect(JSON.stringify(request.messages)).not.toContain('第一篇');
    expect(document.body.textContent).toContain('第二篇文章的回复');
  });

  it('没有modal遮罩、焦点圈或滚动锁，聊天和外部写作输入可独立使用', async () => {
    document.body.style.overflow = 'auto';
    await render();
    expect(document.querySelector('[role="dialog"],[aria-modal="true"]')).toBeNull();
    expect(document.body.style.overflow).toBe('auto');
    const writing = document.querySelector<HTMLTextAreaElement>('[aria-label="当前文章正文"]')!;
    const composer = document.querySelector<HTMLTextAreaElement>('[aria-label="向 AI 提问"]')!;
    const writingRoot = document.getElementById('root')!;
    expect(writingRoot.contains(chatPanel())).toBe(false);
    for (const control of [writing, composer]) {
      await act(() => control.focus());
      expect(document.activeElement).toBe(control);
      const event = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });
      await act(() => control.dispatchEvent(event));
      expect(event.defaultPrevented).toBe(false);
    }
    await act(() => writing.focus());
    await type(writing, '聊天保持展开时编辑正文');
    expect(document.activeElement).toBe(writing);
    expect(writing.value).toBe('聊天保持展开时编辑正文');
    expect(document.body.style.overflow).toBe('auto');
    await click('收起 AI 写作聊天');
    await openChat();
    expect(document.body.style.overflow).toBe('auto');
  });

  it('缺少配置禁用输入，失败保留错误并提供重试入口', async () => {
    fetchMock.mockResolvedValueOnce(new Response('{"enabled":false,"model":""}'));
    await render('missing');
    expect(document.querySelector<HTMLTextAreaElement>('[aria-label="向 AI 提问"]')!.disabled).toBe(true);
    expect(document.querySelector('a[href="/settings"]')).not.toBeNull();
    await click('收起 AI 写作聊天');
    fetchMock.mockRejectedValueOnce(new Error('服务暂时不可用'));
    await openChat('error');
    expect(document.body.textContent).toContain('服务暂时不可用');
    await click('重试读取设置');
    await settledChat();
    expect(document.querySelector<HTMLTextAreaElement>('[aria-label="向 AI 提问"]')!.disabled).toBe(false);
  });
});
