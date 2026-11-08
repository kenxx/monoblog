// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { CreationDialog } from './CreationDialog';
import { Field, Input } from './ui';

let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById('root')!);
});
afterEach(async () => {
  await act(() => root.unmount());
});

it('重新打开较长的编辑表单时回到顶部，聚焦名称不滚走弹窗标题', async () => {
  const render = (open: boolean) =>
    act(() =>
      root.render(
        <CreationDialog
          title="编辑相册信息"
          open={open}
          busy={false}
          onClose={vi.fn()}
          onSubmit={vi.fn()}
          submitLabel="保存信息"
        >
          <Field label="相册名称">
            <Input defaultValue="旅行" />
          </Field>
          <div>封面选择区域</div>
        </CreationDialog>,
      ),
    );
  await render(true);
  const panel = document.querySelector<HTMLElement>('[role="dialog"]')!;
  const input = panel.querySelector<HTMLInputElement>('input')!;
  panel.scrollTop = 180;
  await render(false);
  await render(true);
  expect(panel.scrollTop).toBe(0);
  expect(document.activeElement).toBe(input);
});
