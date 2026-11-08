// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MarkdownEditor } from './MarkdownEditor';
import { ArticleAiAction } from './ai/ArticleAiTools';

vi.mock('../../lib/markdown', () => ({ renderMarkdown: async () => '' }));
const action = vi.fn();
const change = vi.fn();
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById('root')!);
  action.mockReset();
  change.mockReset();
  Object.defineProperty(Range.prototype, 'getClientRects', { configurable: true, value: () => [] });
  Object.defineProperty(Range.prototype, 'getBoundingClientRect', {
    configurable: true,
    value: () => ({ left: 0, right: 0, top: 0, bottom: 0, width: 0, height: 0 }),
  });
});
afterEach(async () => {
  await act(() => root.unmount());
});
async function click(label: string) {
  const button = [...document.querySelectorAll('button')].find(
    (element) => element.getAttribute('aria-label') === label || element.textContent === label,
  )!;
  await act(() => button.click());
}

describe('编辑区域的 AI 润色入口', () => {
  it('三个模式的 AI 按钮与公式等格式按钮属于同一工具栏，点击不改写正文', async () => {
    await act(() =>
      root.render(
        <MarkdownEditor
          value="原正文"
          onChange={change}
          headerAction={<ArticleAiAction action="polish" onAction={action} disabled={false} />}
        />,
      ),
    );
    for (const mode of ['所见即所得', '源码', '双栏']) {
      await click(mode);
      const button = document.querySelector<HTMLButtonElement>('[aria-label="AI 润色正文"]')!;
      const toolbar = document.querySelector<HTMLElement>('[role="toolbar"][aria-label="正文格式"]')!;
      const formula = toolbar.querySelector<HTMLButtonElement>('[aria-label="公式"]')!;
      const bold = toolbar.querySelector<HTMLButtonElement>('[aria-label="加粗"]')!;
      expect(button.closest('[role="toolbar"]')).toBe(toolbar);
      expect(button.parentElement).toBe(formula.parentElement);
      expect(button.parentElement).toBe(bold.parentElement);
      expect(button.parentElement).toBe(toolbar);
      expect([...toolbar.querySelectorAll(':scope > button')]).toContain(button);
      expect(document.querySelectorAll('[aria-label="AI 润色正文"]')).toHaveLength(1);
      expect(toolbar.querySelector('[aria-label="Markdown 源码"],[aria-label="所见即所得正文"]')).toBeNull();
      await click('AI 润色正文');
      if (mode === '所见即所得') {
        expect(document.querySelector('[aria-label="所见即所得正文"]')!.textContent).toBe('原正文');
      } else {
        expect(document.querySelector<HTMLTextAreaElement>('[aria-label="Markdown 源码"]')!.value).toBe('原正文');
      }
    }
    expect(action.mock.calls).toEqual([['polish'], ['polish'], ['polish']]);
    expect(change).not.toHaveBeenCalled();
  });

  it('禁用状态下工具栏内的 AI 按钮不会触发润色或修改正文', async () => {
    await act(() =>
      root.render(
        <MarkdownEditor
          value="原正文"
          onChange={change}
          disabled
          headerAction={<ArticleAiAction action="polish" onAction={action} disabled />}
        />,
      ),
    );
    const toolbar = document.querySelector<HTMLElement>('[role="toolbar"][aria-label="正文格式"]')!;
    const button = toolbar.querySelector<HTMLButtonElement>('[aria-label="AI 润色正文"]')!;
    expect(button.disabled).toBe(true);
    await click('AI 润色正文');
    expect(action).not.toHaveBeenCalled();
    expect(change).not.toHaveBeenCalled();
    expect(document.querySelector('[aria-label="所见即所得正文"]')!.textContent).toBe('原正文');
  });
});
