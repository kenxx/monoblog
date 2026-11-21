// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readMetadata } from '../../lib/markdown-metadata';
import { ArticleMetadataPanel, ArticleMetadataSidebar } from './ArticleMetadata';

const onAiAction = vi.fn();
let root: ReturnType<typeof createRoot>;
const form = {
  title: '文章标题',
  slug: 'article',
  categoryId: '2',
  tagIds: [3],
  summary: '摘要',
  commentsEnabled: false,
  isPage: true,
  navOrder: 0,
  coverUrl: '',
  content: '<metadata>\ntitle: 文章标题\ncategory: 技术\ntags: Rust\n</metadata>\n正文',
};
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById('root')!);
  onAiAction.mockReset();
});
afterEach(async () => {
  await act(() => root.unmount());
});
async function render({ slugLocked = false, disabled = false } = {}) {
  const props = {
    form,
    updateForm: () => {},
    categories: [{ id: 2, name: '技术', slug: 'tech', description: '', sort_order: 0 }],
    allTags: [{ id: 3, name: 'Rust', slug: 'rust' }],
    addTag: () => {},
    savedId: null,
    slugLocked,
    slugLoading: false,
    slugError: '',
    regenerateSlug: () => {},
    normalizeSlug: async () => {},
    metadata: readMetadata(form.content).metadata,
    metadataError: '',
    disabled,
    onCoverUploading: () => {},
    onTagCreating: () => {},
    onPickCover: () => {},
    onAiAction,
  };
  await act(() =>
    root.render(
      <>
        <ArticleMetadataPanel {...props} />
        <aside>
          <ArticleMetadataSidebar {...props} />
        </aside>
      </>,
    ),
  );
}
function buttons(label: string) {
  return [...document.querySelectorAll<HTMLButtonElement>(`[aria-label="${label}"]`)];
}

describe('文章字段旁的 AI 操作', () => {
  it('标题和标签 AI 跟随对应控件的右侧，标签关联保持唯一', async () => {
    await render();
    expect(document.querySelector('[aria-label="AI 写作工具"]')).toBeNull();
    for (const button of buttons('AI 润色标题')) {
      const group = button.parentElement!;
      const label = group.previousElementSibling as HTMLLabelElement;
      expect(label.textContent).toBe('标题');
      expect(label.control).toBe(group.querySelector('input'));
      expect(group.lastElementChild).toBe(button);
      expect(group.className).toContain('focus-within:ring-2');
      expect(button.title).toBe('AI 润色标题');
      expect(button.querySelector('svg')!.closest('[aria-hidden="true"]')).not.toBeNull();
    }
    const [inlineTags, drawerTags] = buttons('AI 自动标签');
    const inlineGroup = inlineTags.parentElement!;
    const inlineLabel = inlineGroup.previousElementSibling as HTMLLabelElement;
    expect(inlineLabel.control).toBe(inlineGroup.querySelector('input'));
    expect(inlineGroup.lastElementChild).toBe(inlineTags);
    const fieldset = drawerTags.closest('fieldset')!;
    expect(document.getElementById(fieldset.getAttribute('aria-labelledby')!)?.textContent).toBe('标签');
    expect(drawerTags.parentElement?.querySelector('[aria-pressed="true"]')?.textContent).toBe('Rust');
    expect(drawerTags.parentElement?.querySelector('[aria-label="新标签名称"]')).toBeNull();
    for (const label of document.querySelectorAll('label')) {
      expect(label.control).not.toBeNull();
      expect(label.querySelector('button')).toBeNull();
    }
    await act(() => inlineTags.click());
    await act(() => drawerTags.click());
    expect(onAiAction.mock.calls).toEqual([['tags'], ['tags']]);
  });

  it('slug和分类在输入右侧共用控件边框，保留原拼音按钮且关联可见Select', async () => {
    await render();
    for (const button of buttons('AI 生成 slug')) {
      const group = button.parentElement!;
      expect(group.querySelector('[placeholder="my-first-post"]')).not.toBeNull();
      expect(group.querySelector('[aria-label="自动生成"]')).not.toBeNull();
      expect(group.className).toContain('focus-within:ring-2');
      const input = group.querySelector('input')!;
      expect((group.previousElementSibling as HTMLLabelElement).control).toBe(input);
    }
    for (const button of buttons('AI 自动分类')) {
      const group = button.parentElement!;
      const control = group.querySelector('[role="combobox"],input')!;
      expect((group.previousElementSibling as HTMLLabelElement).control).toBe(control);
      expect(group.lastElementChild).toBe(button);
      expect(group.className).toContain('focus-within:ring-2');
      await act(() => button.click());
    }
    expect(onAiAction.mock.calls).toEqual([['category'], ['category']]);
  });

  it('摘要按钮位于textarea右上角并预留文字空间，禁用和固定slug状态正确', async () => {
    await render();
    for (const button of buttons('AI 自动摘要')) {
      const position = button.parentElement!;
      expect(position.className).toContain('absolute right-1.5 top-1.5');
      const textarea = position.parentElement!.querySelector('textarea')!;
      expect(textarea.className).toContain('pr-11');
      expect((position.parentElement!.previousElementSibling as HTMLLabelElement).control).toBe(textarea);
      await act(() => button.click());
    }
    expect(onAiAction.mock.calls).toEqual([['summary'], ['summary']]);
    await render({ slugLocked: true, disabled: true });
    expect(buttons('AI 生成 slug')).toHaveLength(0);
    expect(
      [...document.querySelectorAll<HTMLButtonElement>('[aria-haspopup="dialog"]')].every((button) => button.disabled),
    ).toBe(true);
    expect(
      [...document.querySelectorAll<HTMLInputElement>('[placeholder="my-first-post"]')].every(
        (input) => input.readOnly,
      ),
    ).toBe(true);
  });
});
