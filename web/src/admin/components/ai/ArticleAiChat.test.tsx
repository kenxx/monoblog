// @vitest-environment jsdom
import { act, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ArticleForm } from '../../lib/article-form';
import { Input } from '../ui';
import { ArticleAiChat } from './ArticleAiChat';

const mock = vi.hoisted(() => ({ mounted: vi.fn(), onOpenChange: vi.fn() }));
vi.mock('./AiWritingChat', () => ({
  default: function Chat() {
    const [question, setQuestion] = useState('');
    const [instance] = useState(() => {
      mock.mounted();
      return '当前文章的聊天';
    });
    return (
      <>
        <p>{instance}</p>
        <Input aria-label="聊天草稿" value={question} onChange={(event) => setQuestion(event.target.value)} />
      </>
    );
  },
}));

const form: ArticleForm = {
  title: '标题',
  slug: 'slug',
  categoryId: '',
  tagIds: [],
  summary: '',
  content: '正文',
  coverUrl: '',
  commentsEnabled: false,
  isPage: false,
  navOrder: 0,
};
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  document.body.innerHTML = '<div id="root"></div>';
  document.body.style.overflow = 'auto';
  mock.mounted.mockClear();
  mock.onOpenChange.mockClear();
  root = createRoot(document.getElementById('root')!);
});
afterEach(async () => {
  await act(() => root.unmount());
});
async function render(disabled = false) {
  await act(() =>
    root.render(
      <>
        <Input aria-label="文章正文" defaultValue="正文" />
        <ArticleAiChat
          form={form}
          updateForm={() => {}}
          categories={[]}
          allTags={[]}
          disabled={disabled}
          onOpenChange={mock.onOpenChange}
        />
        <Input aria-label="写作区末尾" />
      </>,
    ),
  );
}
function toggle() {
  return document.querySelector<HTMLButtonElement>('[aria-controls]')!;
}
function region() {
  return document.querySelector<HTMLElement>('[role="region"]')!;
}
async function click(button: HTMLButtonElement) {
  await act(() => {
    button.focus();
    button.click();
  });
}
async function change(input: HTMLInputElement, value: string) {
  await act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

describe('左下角 AI 悬浮聊天窗', () => {
  it('悬浮窗挂到页面外部，按需展开且不改变写作 DOM、焦点或滚动锁', async () => {
    await render();
    const writingRoot = document.getElementById('root')!;
    const writingMarkup = writingRoot.innerHTML;
    const writingNodes = [...writingRoot.childNodes];
    writingRoot.scrollTop = 240;
    expect(writingRoot.contains(toggle())).toBe(false);
    expect(document.body.contains(toggle())).toBe(true);
    expect(mock.mounted).not.toHaveBeenCalled();
    expect(toggle().getAttribute('aria-haspopup')).toBeNull();
    expect(toggle().getAttribute('aria-expanded')).toBe('false');
    await click(toggle());
    expect(mock.onOpenChange).toHaveBeenLastCalledWith(true);
    expect(region().hidden).toBe(false);
    expect(region().id).toBe(toggle().getAttribute('aria-controls'));
    expect(writingRoot.contains(region())).toBe(false);
    expect(document.body.contains(region())).toBe(true);
    expect([...writingRoot.childNodes]).toEqual(writingNodes);
    expect(writingRoot.innerHTML).toBe(writingMarkup);
    expect(writingRoot.scrollTop).toBe(240);
    expect(document.querySelector('[role="dialog"],[aria-modal="true"]')).toBeNull();
    expect(document.body.style.overflow).toBe('auto');
    expect(document.activeElement).toBe(toggle());
    const writing = document.querySelector<HTMLInputElement>('[aria-label="文章正文"]')!;
    writing.focus();
    await change(writing, '一边写作一边讨论');
    expect(writing.value).toBe('一边写作一边讨论');
    expect(document.activeElement).toBe(writing);
    const tab = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });
    writing.dispatchEvent(tab);
    expect(tab.defaultPrevented).toBe(false);
  });

  it('同一个按钮反复展开和收起，保留组件及未发送的聊天输入', async () => {
    await render();
    await click(toggle());
    const draft = document.querySelector<HTMLInputElement>('[aria-label="聊天草稿"]')!;
    await change(draft, '先记下这个问题');
    const mountedPanel = region();
    await click(toggle());
    expect(mountedPanel.hidden).toBe(true);
    expect(mock.onOpenChange).toHaveBeenLastCalledWith(false);
    expect(mountedPanel.hasAttribute('inert')).toBe(true);
    expect(toggle().getAttribute('aria-expanded')).toBe('false');
    await click(toggle());
    expect(region()).toBe(mountedPanel);
    expect(mock.onOpenChange).toHaveBeenLastCalledWith(true);
    expect(document.querySelector('[aria-label="聊天草稿"]')).toBe(draft);
    expect(draft.value).toBe('先记下这个问题');
    expect(mock.mounted).toHaveBeenCalledTimes(1);
  });

  it('卸载时移除悬浮窗及 launcher，不留下 body 中的聊天入口', async () => {
    await render();
    await click(toggle());
    const mountedPanel = region();
    const launcher = toggle();
    await act(() => root.render(<p>离开写作页面</p>));
    expect(mountedPanel.isConnected).toBe(false);
    expect(launcher.isConnected).toBe(false);
    expect(document.querySelector('[aria-label="展开 AI 写作聊天"],[aria-label="收起 AI 写作聊天"]')).toBeNull();
    expect(document.body.style.overflow).toBe('auto');
  });

  it('面板头部可以收起，焦点从面板返回展开按钮', async () => {
    await render();
    await click(toggle());
    await click(region().querySelector<HTMLButtonElement>('[aria-label="收起 AI 写作聊天"]')!);
    expect(region().hidden).toBe(true);
    expect(document.activeElement).toBe(toggle());
    expect(toggle().getAttribute('aria-label')).toBe('展开 AI 写作聊天');
  });

  it('其他文章操作忙碌时仍允许展开和收起聊天面板', async () => {
    await render(true);
    expect(toggle().disabled).toBe(false);
    await click(toggle());
    expect(region().hidden).toBe(false);
    await click(toggle());
    expect(region().hidden).toBe(true);
  });
});
