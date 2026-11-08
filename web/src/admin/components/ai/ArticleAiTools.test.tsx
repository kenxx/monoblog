// @vitest-environment jsdom
import { act, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AiGenerateResult } from '../../api/ai';
import type { ArticleForm, FormUpdate } from '../../lib/article-form';
import { updateArticleForm } from '../../lib/article-form';
import { readMetadata } from '../../../lib/markdown-metadata';
import { Btn } from '../ui';
import { useArticleAi } from '../../lib/useArticleAi';
import { ArticleMetadataSidebar } from '../ArticleMetadata';
import { ArticleAiAction, ArticleAiTools } from './ArticleAiTools';

const mocks = vi.hoisted(() => ({ getSettings: vi.fn(), generate: vi.fn() }));
vi.mock('../../api/ai', () => ({ aiApi: mocks }));
const categories = [{ id: 2, name: '技术', slug: 'tech', description: '', sort_order: 0 }];
const tags = [{ id: 3, name: 'Rust', slug: 'rust' }];
const initial: ArticleForm = {
  title: '旧标题',
  slug: 'fixed-link',
  categoryId: '2',
  tagIds: [3],
  summary: '原摘要',
  commentsEnabled: true,
  isPage: false,
  navOrder: 0,
  coverUrl: '/cover.png',
  content:
    '<metadata>\n# 自定义备注\ntitle: 旧标题\nslug: fixed-link\ncategory: 技术\ntags: Rust\ncustom: retained\n</metadata>\n\n原正文 **保留格式**',
};
let root: ReturnType<typeof createRoot>;
let current: ArticleForm;
function Harness({ source = initial, slugLocked = false }: { source?: ArticleForm; slugLocked?: boolean }) {
  const [form, setForm] = useState(source);
  current = form;
  function updateForm(update: FormUpdate) {
    setForm((old) =>
      updateArticleForm(old, typeof update === 'function' ? update(old) : update, categories, tags, {
        slugTouched: true,
        slugLocked: false,
      }),
    );
  }
  const ai = useArticleAi({ form, updateForm, categories, allTags: tags, disabled: false, slugLocked });
  return (
    <MemoryRouter>
      <ArticleMetadataSidebar
        form={form}
        updateForm={updateForm}
        categories={categories}
        allTags={tags}
        savedId={9}
        slugLocked={slugLocked}
        slugLoading={false}
        slugError=""
        regenerateSlug={() => {}}
        normalizeSlug={async () => {}}
        metadata={readMetadata(form.content).metadata}
        metadataError=""
        disabled={false}
        onAiAction={ai.open}
        addTag={() => {}}
        onCoverUploading={() => {}}
        onTagCreating={() => {}}
        onPickCover={() => {}}
      />
      <div>
        <ArticleAiAction action="polish" onAction={ai.open} disabled={false} />
      </div>
      <ArticleAiTools ai={ai} disabled={false} />
      <Btn onClick={() => updateForm({ title: '自己写的新标题' })}>修改标题</Btn>
      <Btn onClick={() => updateForm({ navOrder: 7 })}>修改隐藏设置</Btn>
    </MemoryRouter>
  );
}
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById('root')!);
  vi.resetAllMocks();
  mocks.getSettings.mockResolvedValue({ enabled: true, model: 'test-model', api_key_set: false });
});
afterEach(async () => {
  await act(() => root.unmount());
});
async function render(source?: ArticleForm, slugLocked = false) {
  await act(() => root.render(<Harness source={source} slugLocked={slugLocked} />));
}
async function click(label: string) {
  const button = [...document.querySelectorAll('button')].find(
    (item) => item.textContent === label || item.getAttribute('aria-label') === `AI ${label}`,
  )!;
  await act(() => button.click());
}
async function generate(label: string, result: AiGenerateResult) {
  mocks.generate.mockResolvedValue(result);
  await click(label);
  await click('生成建议');
}

describe('AI 写作建议', () => {
  it('仅手动应用标题，沿用 slug，发送正文及当前标题摘要分类标签', async () => {
    await render();
    expect(mocks.getSettings).not.toHaveBeenCalled();
    await generate('润色标题', { action: 'title', text: '润色后的标题' });
    expect(current.title).toBe('旧标题');
    expect(mocks.generate).toHaveBeenCalledWith(
      {
        action: 'title',
        context: {
          title: '旧标题',
          content_md: '\n原正文 **保留格式**',
          summary: '原摘要',
          category: '技术',
          tags: ['Rust'],
        },
      },
      expect.any(AbortSignal),
    );
    await click('应用到草稿');
    expect(current.title).toBe('润色后的标题');
    expect(current.slug).toBe('fixed-link');
    expect(readMetadata(current.content).body).toBe('\n原正文 **保留格式**');
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });

  it('正文润色精确保留原元信息注释、未知字段、封面和链接', async () => {
    await render();
    await generate('润色正文', {
      action: 'polish',
      text: '<metadata>\nslug: unexpected\n</metadata>\n改善后的 **正文**',
    });
    await click('应用到草稿');
    expect(readMetadata(current.content).prefix).toBe(readMetadata(initial.content).prefix);
    expect(readMetadata(current.content).body).toBe('改善后的 **正文**');
    expect(current).toMatchObject({ title: '旧标题', slug: 'fixed-link', coverUrl: '/cover.png' });
  });

  it('摘要应用共用元信息状态而不改正文', async () => {
    await render();
    await generate('自动摘要', { action: 'summary', text: '新的摘要' });
    await click('应用到草稿');
    expect(current.summary).toBe('新的摘要');
    expect(readMetadata(current.content).metadata?.summary).toBe('新的摘要');
    expect(readMetadata(current.content).body).toBe(readMetadata(initial.content).body);
  });

  it('分类与标签建议作为待保存名称，不在生成或应用时创建分类标签', async () => {
    await render();
    await generate('自动分类', { action: 'category', category: '新分类' });
    await click('应用到草稿');
    expect(current.categoryId).toBe('');
    expect(readMetadata(current.content).metadata?.category).toBe('新分类');
    await generate('自动标签', { action: 'tags', tags: ['Rust', '新标签'] });
    expect(mocks.generate.mock.calls[1][0].tag_count).toBe(5);
    await click('应用到草稿');
    expect(current.tagIds).toEqual([3]);
    expect(readMetadata(current.content).metadata?.tags).toEqual(['Rust', '新标签']);
  });

  it.each(['修改标题', '修改隐藏设置'])('请求期间后续修改使建议不能覆盖新草稿：%s', async (label) => {
    let resolve!: (result: AiGenerateResult) => void;
    mocks.generate.mockImplementation(
      () =>
        new Promise((finish) => {
          resolve = finish;
        }),
    );
    await render();
    await click('润色标题');
    await click('生成建议');
    await click(label);
    await act(() => resolve({ action: 'title', text: '迟到的标题' }));
    const apply = [...document.querySelectorAll('button')].find((item) => item.textContent === '应用到草稿')!;
    expect(apply.disabled).toBe(true);
    expect(document.body.textContent).toContain('文章已有修改');
    await act(() => apply.click());
    expect(current.title).not.toBe('迟到的标题');
  });

  it('建议展示期间编辑草稿，同样拒绝应用', async () => {
    await render();
    await generate('润色标题', { action: 'title', text: '旧建议' });
    await click('修改标题');
    expect([...document.querySelectorAll('button')].find((item) => item.textContent === '应用到草稿')!.disabled).toBe(
      true,
    );
    expect(current.title).toBe('自己写的新标题');
  });

  it('连续点击只启动一轮；取消中止请求且迟到结果不能成为新建议', async () => {
    let resolve!: (result: AiGenerateResult) => void;
    mocks.generate.mockImplementation(
      () =>
        new Promise((finish) => {
          resolve = finish;
        }),
    );
    await render();
    await click('润色标题');
    const start = [...document.querySelectorAll('button')].find((item) => item.textContent === '生成建议')!;
    await act(() => {
      start.click();
      start.click();
    });
    expect(mocks.generate).toHaveBeenCalledTimes(1);
    const signal = mocks.generate.mock.calls[0][1] as AbortSignal;
    await click('停止生成');
    expect(signal.aborted).toBe(true);
    await act(() => resolve({ action: 'title', text: '已取消结果' }));
    expect(document.body.textContent).not.toContain('已取消结果');
    expect(current.title).toBe('旧标题');
  });

  it('离开写作页取消请求，迟到建议不再更新已卸载状态', async () => {
    let resolve!: (result: AiGenerateResult) => void;
    mocks.generate.mockImplementation(
      () =>
        new Promise((finish) => {
          resolve = finish;
        }),
    );
    await render();
    await click('润色标题');
    await click('生成建议');
    const signal = mocks.generate.mock.calls[0][1] as AbortSignal;
    await act(() => root.render(<p>文章列表</p>));
    expect(signal.aborted).toBe(true);
    await act(() => resolve({ action: 'title', text: '迟到结果' }));
    expect(document.body.textContent).toBe('文章列表');
  });

  it('模型仅返回元信息时拒绝空正文，不提供清空正文的应用按钮', async () => {
    await render();
    await generate('润色正文', { action: 'polish', text: '<metadata>\ntitle: 新标题\n</metadata>' });
    expect(document.body.textContent).toContain('AI 未返回有效正文');
    expect([...document.querySelectorAll('button')].some((item) => item.textContent === '应用到草稿')).toBe(false);
    expect(current.content).toBe(initial.content);
  });

  it('未配置时给出系统设置入口，读取失败可以重试', async () => {
    mocks.getSettings.mockResolvedValueOnce({ enabled: false, model: '' });
    await render();
    await click('润色标题');
    await click('生成建议');
    expect(mocks.generate).not.toHaveBeenCalled();
    expect(document.querySelector<HTMLAnchorElement>('a[href="/settings"]')?.textContent).toBe('前往系统设置');
    mocks.generate.mockResolvedValue({ action: 'title', text: '重试结果' });
    await click('生成建议');
    expect(document.querySelector<HTMLTextAreaElement>('[role="dialog"] textarea')!.value).toBe('重试结果');
  });

  it('标签数量限定 1–10，空建议和网络异常能清晰重试', async () => {
    await render();
    await click('自动标签');
    const input = document.querySelector<HTMLInputElement>('input[type="number"]')!;
    await act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, '11');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await click('生成建议');
    expect(mocks.generate).not.toHaveBeenCalled();
    expect(document.body.textContent).toContain('标签数量必须是 1–10');
    await click('取消');
    await generate('润色标题', { action: 'title', text: '   ' });
    expect(document.body.textContent).toContain('AI 未返回有效建议');
    mocks.generate.mockRejectedValueOnce(new Error('模型连接失败'));
    await click('生成建议');
    expect(document.body.textContent).toContain('模型连接失败');
  });

  it('未发布提供独立的 AI slug 按钮，发布过的文章隐藏它并保留固定链接', async () => {
    await render();
    const button = document.querySelector<HTMLButtonElement>('[aria-label="AI 生成 slug"]')!;
    expect(button.getAttribute('aria-haspopup')).toBe('dialog');
    expect(button.parentElement?.contains(document.querySelector('[placeholder="my-first-post"]'))).toBe(true);
    await generate('生成 slug', { action: 'slug', text: 'improved-article-link' });
    await click('应用到草稿');
    expect(current.slug).toBe('improved-article-link');
    await act(() => root.render(<Harness source={initial} slugLocked />));
    expect(document.querySelector('[aria-label="AI 生成 slug"]')).toBeNull();
    expect(document.querySelector<HTMLInputElement>('[placeholder="my-first-post"]')!.readOnly).toBe(true);
  });
});
