// @vitest-environment jsdom
import { act, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useWebsitePublication } from './useWebsitePublication';

const mocks = vi.hoisted(() => ({ build: vi.fn(), pending: vi.fn() }));
vi.mock('../api/client', () => ({ adminApi: { triggerBuild: mocks.build } }));
let root: ReturnType<typeof createRoot>;
let mounted = false;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById('root')!);
  mounted = true;
  mocks.build.mockReset();
  mocks.pending.mockReset();
});
afterEach(async () => {
  if (mounted) await act(() => root.unmount());
});
function Publisher() {
  const [dirty, setDirty] = useState(false);
  const publication = useWebsitePublication(
    {
      progress: () => '发布中',
      success: () => (dirty ? '旧版本已上线，还有修改' : '已上线'),
      failure: () => '更新失败',
    },
    '',
    mocks.pending,
  );
  return (
    <>
      <button onClick={() => void publication.publish('article')}>发布</button>
      <button onClick={() => void publication.retry()}>重试</button>
      <button onClick={() => setDirty(true)}>修改</button>
      <p>{publication.notice}</p>
      <p>{publication.error}</p>
      <p>{publication.pending}</p>
    </>
  );
}
async function click(label: string) {
  await act(() =>
    Array.from(document.querySelectorAll('button'))
      .find((button) => button.textContent === label)!
      .click(),
  );
}
describe('共用网站发布流程', () => {
  it('同一帧双击及发布中重试只启动一次，成功提示读取最新草稿状态', async () => {
    let finish!: (value: { ok: boolean }) => void;
    mocks.build.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    await act(() => root.render(<Publisher />));
    const button = document.querySelector<HTMLButtonElement>('button')!;
    await act(() => {
      button.click();
      button.click();
    });
    await click('重试');
    await click('修改');
    expect(mocks.build).toHaveBeenCalledTimes(1);
    await act(() => finish({ ok: true }));
    expect(document.body.textContent).toContain('旧版本已上线，还有修改');
    expect(mocks.pending.mock.calls).toEqual([[true], [false]]);
  });
  it.each(['failed-result', 'network'])('失败保留待发布状态，重试成功后清除：%s', async (failure) => {
    if (failure === 'network') mocks.build.mockRejectedValueOnce(new Error('private log'));
    else mocks.build.mockResolvedValueOnce({ ok: false });
    mocks.build.mockResolvedValueOnce({ ok: true });
    await act(() => root.render(<Publisher />));
    await click('发布');
    expect(document.body.textContent).toContain('更新失败');
    expect(document.body.textContent).toContain('article');
    expect(document.body.textContent).not.toContain('private log');
    await click('重试');
    expect(document.body.textContent).toContain('已上线');
    expect(document.body.textContent).not.toContain('更新失败');
    expect(document.body.textContent).not.toContain('article');
    expect(mocks.build).toHaveBeenCalledTimes(2);
  });
  it('卸载后迟到结果不回写父组件的发布状态', async () => {
    let finish!: (value: { ok: boolean }) => void;
    mocks.build.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    await act(() => root.render(<Publisher />));
    await click('发布');
    await act(() => root.unmount());
    mounted = false;
    await act(() => finish({ ok: true }));
    expect(mocks.pending.mock.calls).toEqual([[true]]);
  });
});
