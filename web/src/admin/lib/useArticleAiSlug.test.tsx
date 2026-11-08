// @vitest-environment jsdom
import { act, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AiGenerateResult } from '../api/ai';
import { readMetadata } from '../../lib/markdown-metadata';
import { updateArticleForm, type ArticleForm, type FormUpdate } from './article-form';
import { useArticleAi, type ArticleAiController } from './useArticleAi';

const mocks = vi.hoisted(() => ({ getSettings: vi.fn(), generate: vi.fn() }));
vi.mock('../api/ai', () => ({ aiApi: mocks }));
const initial: ArticleForm = {
  title: '中文写作标题',
  slug: 'old-slug',
  categoryId: '',
  tagIds: [],
  summary: '摘要',
  commentsEnabled: false,
  isPage: false,
  navOrder: 0,
  coverUrl: '',
  content: '<metadata>\n# 保留备注\ntitle: 中文写作标题\nslug: old-slug\ncustom: retained\n</metadata>\n\n原正文。',
};
let root: ReturnType<typeof createRoot>;
let ai: ArticleAiController;
let form: ArticleForm;
let update: (patch: FormUpdate) => void;
let lock: (value: boolean) => void;
let busy: (value: boolean) => void;
function Harness({ locked = false }: { locked?: boolean }) {
  const [current, setCurrent] = useState(initial);
  const [slugLocked, setSlugLocked] = useState(locked);
  const [disabled, setDisabled] = useState(false);
  form = current;
  lock = setSlugLocked;
  busy = setDisabled;
  update = (patch) =>
    setCurrent((old) =>
      updateArticleForm(old, typeof patch === 'function' ? patch(old) : patch, [], [], {
        slugTouched: true,
        slugLocked,
      }),
    );
  ai = useArticleAi({ form: current, updateForm: update, categories: [], allTags: [], disabled, slugLocked });
  return <p>{current.slug}</p>;
}
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById('root')!);
  vi.resetAllMocks();
  mocks.getSettings.mockResolvedValue({ enabled: true, model: 'fixture-model' });
});
afterEach(async () => {
  await act(() => root.unmount());
});
async function render(locked = false) {
  await act(() => root.render(<Harness locked={locked} />));
}
async function generate(text = 'clear-writing-title') {
  mocks.generate.mockResolvedValueOnce({ action: 'slug', text });
  await act(() => ai.open('slug'));
  await act(() => ai.generate());
}

describe('AI slug 草稿保护', () => {
  it('根据标题和正文生成英文链接，确认应用时同步元信息并保留正文和未知字段', async () => {
    await render();
    await generate();
    expect(form.slug).toBe('old-slug');
    expect(mocks.generate).toHaveBeenCalledWith(
      {
        action: 'slug',
        context: {
          title: initial.title,
          content_md: '\n原正文。',
          summary: initial.summary,
          category: '',
          tags: [],
        },
      },
      expect.any(AbortSignal),
    );
    await act(() => ai.apply());
    expect(form.slug).toBe('clear-writing-title');
    expect(readMetadata(form.content).metadata?.slug).toBe('clear-writing-title');
    expect(form.content).toContain('# 保留备注');
    expect(form.content).toContain('custom: retained');
    expect(readMetadata(form.content).body).toBe(readMetadata(initial.content).body);
    expect(form.title).toBe(initial.title);
  });

  it.each(['大写链接', 'Uppercase', '-leading', 'trailing-', 'double--dash', 'nested/path', 'a'.repeat(201)])(
    '拒绝非法模型链接：%s',
    async (value) => {
      await render();
      await generate(value);
      expect(ai.proposal).toBeNull();
      expect(ai.error).toContain('AI slug 必须');
      expect(form.slug).toBe('old-slug');
    },
  );

  it('发布过的文章不启动 slug 生成', async () => {
    await render(true);
    await act(() => ai.open('slug'));
    await act(() => ai.generate());
    expect(ai.action).toBeNull();
    expect(mocks.getSettings).not.toHaveBeenCalled();
    expect(mocks.generate).not.toHaveBeenCalled();
  });

  it('生成期间发布使链接固定后，迟到结果不能应用', async () => {
    let finish!: (result: AiGenerateResult) => void;
    mocks.generate.mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    await render();
    await act(() => ai.open('slug'));
    await act(() => {
      void ai.generate();
    });
    await act(() => lock(true));
    await act(() => finish({ action: 'slug', text: 'late-slug' }));
    await act(() => ai.apply());
    expect(ai.error).toContain('slug 保持固定');
    expect(form.slug).toBe('old-slug');
  });

  it.each(['发布锁', '忙碌状态'])('配置读取期间变为%s时不启动模型请求', async (state) => {
    let finish!: (settings: { enabled: boolean; model: string }) => void;
    mocks.getSettings.mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    await render();
    await act(() => ai.open('slug'));
    await act(() => {
      void ai.generate();
    });
    await act(() => (state === '发布锁' ? lock : busy)(true));
    await act(() => finish({ enabled: true, model: 'fixture-model' }));
    expect(mocks.generate).not.toHaveBeenCalled();
    expect(ai.pending).toBe(false);
    expect(ai.error).toContain(state === '发布锁' ? 'slug 保持固定' : '其他操作');
  });

  it('建议展示后手填链接使建议过期，不覆盖新输入', async () => {
    await render();
    await generate();
    await act(() => update({ slug: 'manual-later' }));
    expect(ai.stale).toBe(true);
    await act(() => ai.apply());
    expect(form.slug).toBe('manual-later');
    expect(ai.error).toContain('已有修改');
  });
});
