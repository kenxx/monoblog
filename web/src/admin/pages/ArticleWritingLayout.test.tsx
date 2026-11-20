// @vitest-environment jsdom
import { act, useState, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { createMemoryRouter, Outlet, RouterProvider } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PostDto } from '../api/client';
import { Btn, Input, Textarea } from '../components/ui';
import { DISPLAY_STORAGE_KEY, useDisplayPreferences } from '../lib/display-preferences';
import { readMetadata } from '../../lib/markdown-metadata';
import { ArticleEditPage } from './ArticleEdit';

const mocks = vi.hoisted(() => ({ getPost: vi.fn(), mounted: vi.fn() }));
vi.mock('../api/client', async (original) => {
  const module = await original<typeof import('../api/client')>();
  return {
    ...module,
    adminApi: {
      ...module.adminApi,
      getPost: mocks.getPost,
      listCategories: async () => ({ categories: [] }),
      listTags: async () => ({ tags: [] }),
    },
  };
});
vi.mock('../components/MarkdownEditor', () => ({
  MarkdownEditor: ({
    value,
    onChange,
    metadataEditor,
  }: {
    value: string;
    onChange: (value: string) => void;
    metadataEditor: ReactNode;
  }) => {
    const parsed = readMetadata(value);
    return (
      <div role="group" aria-label="文章编辑器">
        {metadataEditor}
        <Textarea
          aria-label="文章正文"
          value={parsed.body}
          onChange={(event) => onChange(parsed.prefix + event.target.value)}
        />
      </div>
    );
  },
}));
vi.mock('../components/ai/AiWritingChat', () => ({
  default: function Chat() {
    const [question, setQuestion] = useState('');
    useState(() => {
      mocks.mounted();
      return true;
    });
    return <Input aria-label="聊天草稿" value={question} onChange={(event) => setQuestion(event.target.value)} />;
  },
}));

const post: PostDto = {
  revision: 1,
  id: 9,
  title: '布局文章',
  slug: 'writing-layout',
  content_md: '正文',
  summary: '',
  category_id: null,
  status: 'draft',
  is_page: false,
  nav_order: 0,
  comments_enabled: false,
  published_at: null,
  created_at: '2026-10-01T00:00:00Z',
  updated_at: '2026-10-01T00:00:00Z',
  tags: [],
};
let root: ReturnType<typeof createRoot>;
let storedDisplay: string | null;
let previousScrollIntoView: PropertyDescriptor | undefined;
const scrollIntoView = vi.fn();
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  document.body.innerHTML = '<div id="root"></div>';
  document.body.style.overflow = 'auto';
  storedDisplay = window.localStorage.getItem(DISPLAY_STORAGE_KEY);
  window.localStorage.removeItem(DISPLAY_STORAGE_KEY);
  mocks.mounted.mockClear();
  mocks.getPost.mockResolvedValue(post);
  scrollIntoView.mockClear();
  previousScrollIntoView = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollIntoView');
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', {
    value: scrollIntoView,
    configurable: true,
    writable: true,
  });
  vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined);
  root = createRoot(document.getElementById('root')!);
});
afterEach(async () => {
  await act(() => root.unmount());
  if (previousScrollIntoView) Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', previousScrollIntoView);
  else Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView');
  vi.restoreAllMocks();
  if (storedDisplay === null) window.localStorage.removeItem(DISPLAY_STORAGE_KEY);
  else window.localStorage.setItem(DISPLAY_STORAGE_KEY, storedDisplay);
});

function DisplayHarness() {
  const { setWidth } = useDisplayPreferences();
  return (
    <>
      <nav aria-label="页宽选择">
        <Btn onClick={() => setWidth('narrow')}>窄页</Btn>
        <Btn onClick={() => setWidth('half')}>中页</Btn>
        <Btn onClick={() => setWidth('full')}>全页</Btn>
      </nav>
      <main aria-label="文章管理页面">
        <Outlet />
      </main>
    </>
  );
}
async function render() {
  const router = createMemoryRouter(
    [{ element: <DisplayHarness />, children: [{ path: '/articles/:id', element: <ArticleEditPage /> }] }],
    { initialEntries: ['/articles/9'] },
  );
  await act(() => root.render(<RouterProvider router={router} />));
}
function page() {
  return document.querySelector<HTMLElement>('[aria-label="文章管理页面"]')!;
}
function toggle() {
  return document.querySelector<HTMLButtonElement>('button[aria-expanded][aria-label$="AI 写作聊天"]')!;
}
function panel() {
  return document.getElementById(toggle().getAttribute('aria-controls')!)!;
}
function writing() {
  return document.querySelector<HTMLTextAreaElement>('[aria-label="文章正文"]')!;
}
function draft() {
  return document.querySelector<HTMLInputElement>('[aria-label="聊天草稿"]')!;
}
async function click(button: HTMLButtonElement) {
  await act(() => {
    button.focus();
    button.click();
  });
}
async function change(control: HTMLInputElement | HTMLTextAreaElement, value: string) {
  await act(() => {
    const prototype =
      control instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(prototype, 'value')!.set!.call(control, value);
    control.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

describe('文章编辑页与客服式 AI 悬浮窗', () => {
  it('展开和两种收起入口不改变文章 DOM 或滚动，悬浮窗在写作页面外保留', async () => {
    await render();
    const writingPage = page();
    const body = writing();
    const editor = body.parentElement!;
    const markup = writingPage.innerHTML;
    const ancestors = [body.parentElement, body.parentElement?.parentElement];
    writingPage.scrollTop = 360;
    editor.scrollTop = 120;
    expect(writingPage.contains(toggle())).toBe(false);
    expect(document.getElementById('root')!.contains(toggle())).toBe(false);
    expect(toggle().getAttribute('aria-expanded')).toBe('false');
    await click(toggle());
    const chat = panel();
    expect(toggle().getAttribute('aria-expanded')).toBe('true');
    expect(chat.hidden).toBe(false);
    expect(writingPage.contains(chat)).toBe(false);
    expect(document.getElementById('root')!.contains(chat)).toBe(false);
    expect(document.body.contains(chat)).toBe(true);
    expect(chat.contains(body)).toBe(false);
    expect(chat.closest('[role="dialog"],[aria-modal="true"]')).toBeNull();
    expect(writingPage.innerHTML).toBe(markup);
    expect([body.parentElement, body.parentElement?.parentElement]).toEqual(ancestors);
    expect(writingPage.scrollTop).toBe(360);
    expect(editor.scrollTop).toBe(120);
    expect(scrollIntoView).not.toHaveBeenCalled();
    expect(window.scrollTo).not.toHaveBeenCalled();
    body.focus();
    await change(body, '聊天展开时继续写作');
    expect(writing()).toBe(body);
    expect(body.value).toBe('聊天展开时继续写作');
    expect(document.activeElement).toBe(body);
    expect(document.body.style.overflow).toBe('auto');
    await change(draft(), '尚未发送的问题');
    const editedMarkup = writingPage.innerHTML;
    await click(chat.querySelector<HTMLButtonElement>('[aria-label="收起 AI 写作聊天"]')!);
    expect(chat.hidden).toBe(true);
    await click(toggle());
    expect(chat.hidden).toBe(false);
    expect(panel()).toBe(chat);
    expect(draft().value).toBe('尚未发送的问题');
    await click(toggle());
    expect(chat.hidden).toBe(true);
    expect(panel()).toBe(chat);
    expect(writing()).toBe(body);
    expect(writingPage.innerHTML).toBe(editedMarkup);
    expect(writingPage.scrollTop).toBe(360);
    expect(editor.scrollTop).toBe(120);
    expect(scrollIntoView).not.toHaveBeenCalled();
    expect(window.scrollTo).not.toHaveBeenCalled();
    expect(mocks.mounted).toHaveBeenCalledTimes(1);
  });

  it('切换三种后台页宽不会把聊天移入文章或丢失正文和未发送输入', async () => {
    await render();
    await click(toggle());
    const writingPage = page();
    const chat = panel();
    const body = writing();
    const question = draft();
    await change(question, '页宽切换前的问题');
    await change(body, '正在编辑的正文');
    const markup = writingPage.innerHTML;
    for (const [label, width] of [
      ['中页', 'half'],
      ['全页', 'full'],
      ['窄页', 'narrow'],
    ]) {
      await click(
        [...document.querySelectorAll<HTMLButtonElement>('nav button')].find((button) => button.textContent === label)!,
      );
      expect(document.documentElement.dataset.adminWidth).toBe(width);
      expect(page()).toBe(writingPage);
      expect(toggle().getAttribute('aria-expanded')).toBe('true');
      expect(panel()).toBe(chat);
      expect(writingPage.contains(chat)).toBe(false);
      expect(writingPage.innerHTML).toBe(markup);
      expect(writing()).toBe(body);
      expect(draft()).toBe(question);
      expect(body.value).toBe('正在编辑的正文');
      expect(question.value).toBe('页宽切换前的问题');
    }
    expect(scrollIntoView).not.toHaveBeenCalled();
    expect(window.scrollTo).not.toHaveBeenCalled();
    expect(mocks.mounted).toHaveBeenCalledTimes(1);
  });
});
