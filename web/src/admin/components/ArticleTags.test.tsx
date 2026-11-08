// @vitest-environment jsdom
import { act, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../api/client';
import type { TagDto } from '../api/client';
import { ArticleTags } from './ArticleTags';

const mocks = vi.hoisted(() => ({ create: vi.fn(), list: vi.fn(), toggle: vi.fn(), created: vi.fn(), busy: vi.fn() }));
vi.mock('../api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../api/client')>();
  return { ...actual, adminApi: { ...actual.adminApi, createTag: mocks.create, listTags: mocks.list } };
});
const existing: TagDto = { id: 1, name: '已有标签', slug: 'existing' };
const created: TagDto = { id: 2, name: '新标签', slug: 'new-tag' };
let root: ReturnType<typeof createRoot>;
let mounted: boolean;

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById('root')!);
  mounted = true;
  for (const mock of Object.values(mocks)) mock.mockReset();
  mocks.create.mockResolvedValue(created);
  mocks.list.mockResolvedValue({ tags: [existing, created] });
});
afterEach(async () => {
  if (mounted) await act(() => root.unmount());
  vi.restoreAllMocks();
});

function Editor({
  selected = [],
  disabled = false,
  initialTags = [existing],
}: {
  selected?: number[];
  disabled?: boolean;
  initialTags?: TagDto[];
}) {
  const [tags, setTags] = useState(initialTags);
  const [selectedIds, setSelectedIds] = useState(selected);
  const [busy, setBusy] = useState(false);
  return (
    <>
      <button disabled={busy} type="button">
        保存文章
      </button>
      <ArticleTags
        tags={tags}
        selectedIds={selectedIds}
        disabled={disabled || busy}
        onToggle={(id) => {
          mocks.toggle(id);
          setSelectedIds((current) =>
            current.includes(id) ? current.filter((item) => item !== id) : [...current, id],
          );
        }}
        onCreated={(tag) => {
          mocks.created(tag);
          setTags((current) => (current.some((item) => item.id === tag.id) ? current : [...current, tag]));
          setSelectedIds((current) => (current.includes(tag.id) ? current : [...current, tag.id]));
        }}
        onBusyChange={(value) => {
          mocks.busy(value);
          setBusy(value);
        }}
      />
    </>
  );
}
async function render(props: Parameters<typeof Editor>[0] = {}) {
  await act(() => root.render(<Editor {...props} />));
}
function input() {
  return document.querySelector<HTMLInputElement>('[aria-label="新标签名称"]')!;
}
function button(text: string) {
  return Array.from(document.querySelectorAll('button')).find((item) => item.textContent === text)!;
}
async function click(text: string) {
  await act(() => button(text).click());
}
async function name(value: string) {
  await act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input(), value);
    input().dispatchEvent(new Event('input', { bubbles: true }));
  });
}
async function enter(options: KeyboardEventInit = {}) {
  const event = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true, ...options });
  await act(() => input().dispatchEvent(event));
  return event;
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  return {
    promise: new Promise<T>((done, fail) => {
      resolve = done;
      reject = fail;
    }),
    resolve: (value: T) => resolve(value),
    reject: (reason: unknown) => reject(reason),
  };
}

describe('编辑文章时选择和创建标签', () => {
  it('现有标签可以选择和取消选择，空白名称不能创建', async () => {
    await render();
    expect(button('创建并选中').disabled).toBe(true);
    await name(' \t ');
    expect(button('创建并选中').disabled).toBe(true);
    await enter();
    expect(mocks.create).not.toHaveBeenCalled();
    await click(existing.name);
    expect(button(existing.name).getAttribute('aria-pressed')).toBe('true');
    await click(existing.name);
    expect(button(existing.name).getAttribute('aria-pressed')).toBe('false');
    expect(mocks.toggle.mock.calls).toEqual([[1], [1]]);
  });

  it('创建成功插入并选中新标签，传入去除空白的名称且清空输入', async () => {
    await render({ initialTags: [] });
    await name(' 新标签 ');
    await click('创建并选中');
    expect(mocks.create).toHaveBeenCalledExactlyOnceWith({ name: '新标签' });
    expect(mocks.created).toHaveBeenCalledExactlyOnceWith(created);
    expect(button('新标签').getAttribute('aria-pressed')).toBe('true');
    expect(input().value).toBe('');
    expect(mocks.busy.mock.calls).toEqual([[true], [false]]);
  });

  it.each([false, true])('同名标签直接选中，连续点击不重复切换已选标签：初始已选=%s', async (selected) => {
    await render({ selected: selected ? [existing.id] : [] });
    await name(' 已有标签 ');
    const submit = button('创建并选中');
    await act(() => {
      submit.click();
      submit.click();
    });
    expect(mocks.create).not.toHaveBeenCalled();
    expect(mocks.created).not.toHaveBeenCalled();
    expect(mocks.toggle).toHaveBeenCalledTimes(selected ? 0 : 1);
    expect(button(existing.name).getAttribute('aria-pressed')).toBe('true');
    expect(input().value).toBe('');
  });

  it('Enter创建，但输入法组合输入、native isComposing和229键码不创建', async () => {
    await render();
    await name('新标签');
    await act(() => input().dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true })));
    expect((await enter()).defaultPrevented).toBe(false);
    await act(() => input().dispatchEvent(new CompositionEvent('compositionend', { bubbles: true })));
    await enter({ isComposing: true });
    await enter({ keyCode: 229 });
    expect(mocks.create).not.toHaveBeenCalled();
    expect((await enter()).defaultPrevented).toBe(true);
    expect(mocks.create).toHaveBeenCalledTimes(1);
    expect(button('新标签').getAttribute('aria-pressed')).toBe('true');
  });

  it('禁用时不能切换标签或创建，Enter也不能发请求', async () => {
    await render({ disabled: true });
    expect(input().disabled).toBe(true);
    expect(button(existing.name).disabled).toBe(true);
    await click(existing.name);
    await name('新标签');
    await enter();
    expect(mocks.toggle).not.toHaveBeenCalled();
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it('待创建请求防同轮重入并禁用标签、输入和父保存，失败保留名称可修改后重试', async () => {
    const request = deferred<TagDto>();
    mocks.create.mockReturnValueOnce(request.promise);
    await render();
    await name('失败名称');
    const submit = button('创建并选中');
    await act(() => {
      submit.click();
      submit.click();
    });
    expect(mocks.create).toHaveBeenCalledTimes(1);
    expect(input().disabled).toBe(true);
    expect(button(existing.name).disabled).toBe(true);
    expect(button('保存文章').disabled).toBe(true);
    expect(mocks.busy.mock.calls).toEqual([[true]]);
    await act(() => request.reject(new ApiError(400, '标签名称无效')));
    expect(document.querySelector('[role="alert"]')!.textContent).toBe('标签名称无效');
    expect(input().value).toBe('失败名称');
    expect(button('保存文章').disabled).toBe(false);
    expect(mocks.created).not.toHaveBeenCalled();
    expect(mocks.list).not.toHaveBeenCalled();
    await name('新标签');
    await click('创建并选中');
    expect(mocks.create).toHaveBeenCalledTimes(2);
    expect(mocks.create).toHaveBeenLastCalledWith({ name: '新标签' });
    expect(input().value).toBe('');
    expect(document.querySelector('[role="alert"]')).toBeNull();
    expect(mocks.created).toHaveBeenCalledExactlyOnceWith(created);
  });

  it('409并发重名时重新加载并选中真实标签，等待重新加载期间仍锁住父保存', async () => {
    const refresh = deferred<{ tags: TagDto[] }>();
    mocks.create.mockRejectedValueOnce(new ApiError(409, '标签已存在'));
    mocks.list.mockReturnValueOnce(refresh.promise);
    await render();
    await name('新标签');
    await click('创建并选中');
    expect(mocks.list).toHaveBeenCalledTimes(1);
    expect(button('保存文章').disabled).toBe(true);
    await enter();
    expect(mocks.create).toHaveBeenCalledTimes(1);
    await act(() => refresh.resolve({ tags: [existing, created] }));
    expect(mocks.created).toHaveBeenCalledExactlyOnceWith(created);
    expect(button('新标签').getAttribute('aria-pressed')).toBe('true');
    expect(input().value).toBe('');
    expect(button('保存文章').disabled).toBe(false);
  });

  it.each(['not-found', 'load-failed'])(
    '409找不到精确同名标签或重载失败时显示真实错误，不伪造标签：%s',
    async (mode) => {
      mocks.create.mockRejectedValueOnce(new ApiError(409, '标签名称或slug冲突'));
      if (mode === 'not-found') mocks.list.mockResolvedValueOnce({ tags: [{ ...created, name: '不同的名称' }] });
      else mocks.list.mockRejectedValueOnce(new ApiError(0, '重新加载失败'));
      await render();
      await name('新标签');
      await click('创建并选中');
      expect(document.querySelector('[role="alert"]')!.textContent).toBe(
        mode === 'not-found' ? '标签名称或slug冲突' : '重新加载失败',
      );
      expect(mocks.created).not.toHaveBeenCalled();
      expect(mocks.toggle).not.toHaveBeenCalled();
      expect(input().value).toBe('新标签');
      expect(input().disabled).toBe(false);
      expect(button('保存文章').disabled).toBe(false);
    },
  );

  it.each(['success', 'conflict'])('卸载后迟到的响应不回写父状态或触发重载：%s', async (result) => {
    const request = deferred<TagDto>();
    mocks.create.mockReturnValueOnce(request.promise);
    await render();
    await name('新标签');
    await click('创建并选中');
    await act(() => root.unmount());
    mounted = false;
    await act(() => (result === 'success' ? request.resolve(created) : request.reject(new ApiError(409, '冲突'))));
    expect(mocks.created).not.toHaveBeenCalled();
    expect(mocks.toggle).not.toHaveBeenCalled();
    expect(mocks.list).not.toHaveBeenCalled();
    expect(mocks.busy.mock.calls).toEqual([[true]]);
  });
});
