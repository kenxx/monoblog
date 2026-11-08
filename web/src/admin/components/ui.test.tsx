// @vitest-environment jsdom
import { act, createRef, useState } from 'react';
import type { ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { IconTrash } from '@tabler/icons-react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Btn, Checkbox, Field, IconButton, Input, Select, Textarea } from './ui';

let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById('root')!);
});
afterEach(async () => {
  await act(() => root.unmount());
});
async function render(element: ReactNode) {
  await act(() => root.render(element));
}

describe('后台共用表单控件', () => {
  it('单控件标签关联唯一 id，提示与错误都可被读屏读取', async () => {
    await render(
      <>
        <Field label="名称" hint="公开显示的名称" error="名称不能为空">
          <Input aria-describedby="external" />
        </Field>
        <Field label="说明">
          <Textarea />
        </Field>
      </>,
    );
    const input = document.querySelector('input')!;
    const textarea = document.querySelector('textarea')!;
    const labels = [...document.querySelectorAll('label')];
    expect(labels.map((label) => label.control)).toEqual([input, textarea]);
    expect(input.id).not.toBe(textarea.id);
    expect(input.getAttribute('aria-invalid')).toBe('true');
    const descriptions = input.getAttribute('aria-describedby')!.split(' ');
    expect(descriptions[0]).toBe('external');
    expect(descriptions.slice(1).map((id) => document.getElementById(id)?.textContent)).toEqual([
      '公开显示的名称',
      '名称不能为空',
    ]);
    expect(labels.every((label) => !label.querySelector('input,textarea'))).toBe(true);
  });

  it('复合表单行显式关联主输入，不把动作按钮或多个控件嵌进 label', async () => {
    await render(
      <Field label="地址" htmlFor="address">
        <div>
          <Input id="address" />
          <Btn>选择地址</Btn>
          <Input aria-label="备用地址" />
        </div>
      </Field>,
    );
    const label = document.querySelector('label')!;
    expect(label.control).toBe(document.getElementById('address'));
    expect(label.querySelector('button,input')).toBeNull();
    await render(
      <Field label="范围">
        <Input aria-label="开始" />
        <Input aria-label="结束" />
      </Field>,
    );
    expect(document.querySelector('label')).toBeNull();
    expect(document.body.textContent).toContain('范围');
  });

  it('字段操作紧挨标签文字且作为兄弟元素，按钮名称不污染输入标签', async () => {
    const action = vi.fn();
    await render(
      <Field
        label="标题"
        labelAction={
          <Btn size="sm" aria-label="AI 润色标题" onClick={action}>
            AI
          </Btn>
        }
      >
        <Input />
      </Field>,
    );
    const label = document.querySelector('label')!;
    const button = document.querySelector('button')!;
    expect(label.control).toBe(document.querySelector('input'));
    expect(label.textContent).toBe('标题');
    expect(label.querySelector('button')).toBeNull();
    expect(label.nextElementSibling).toBe(button);
    expect(label.parentElement!.className).toContain('gap-1.5');
    expect(label.parentElement!.className).not.toContain('justify-between');
    await act(() => button.click());
    expect(action).toHaveBeenCalledTimes(1);
  });

  it('有无标签操作都保留 28px 标签行，并排控件输入顶边一致', async () => {
    await render(
      <div className="grid grid-cols-2">
        <Field label="标题" labelAction={<IconButton size="sm" label="AI 润色标题" icon={<IconTrash size={16} />} />}>
          <Input />
        </Field>
        <Field label="slug">
          <Input />
        </Field>
      </div>,
    );
    const labels = [...document.querySelectorAll('label')];
    expect(labels[0].parentElement!.className).toContain('min-h-7');
    expect(labels[1].className).toContain('min-h-7');
    expect(labels[0].parentElement!.className).toContain('mb-1');
    expect(labels[1].className).toContain('mb-1');
    expect(labels.map((label) => label.control)).toEqual([...document.querySelectorAll('input')]);
  });

  it('透传 React ref、原生输入约束与选择框事件', async () => {
    const inputRef = createRef<HTMLInputElement>();
    const textareaRef = createRef<HTMLTextAreaElement>();
    const change = vi.fn();
    await render(
      <>
        <Input ref={inputRef} type="number" min={1} max={100} required />
        <Textarea ref={textareaRef} rows={5} maxLength={80} />
        <Field label="分类">
          <Select defaultValue="first" onChange={change}>
            <option value="first">一</option>
            <option value="second">二</option>
          </Select>
        </Field>
      </>,
    );
    expect(inputRef.current).toBe(document.querySelector('input'));
    expect(inputRef.current?.required).toBe(true);
    expect(inputRef.current?.min).toBe('1');
    expect(inputRef.current?.max).toBe('100');
    expect(textareaRef.current?.rows).toBe(5);
    expect(textareaRef.current?.maxLength).toBe(80);
    const select = document.querySelector<HTMLButtonElement>('[role="combobox"]')!;
    expect(document.querySelector('label')!.control).toBe(select);
    await act(() => select.click());
    const option = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find(
      (item) => item.textContent === '二',
    )!;
    await act(() => option.click());
    expect(change).toHaveBeenCalledTimes(1);
    expect(select.textContent).toContain('二');
  });

  it('有文字的复选框只关联自身，禁用时不切换', async () => {
    const change = vi.fn();
    function Toggles() {
      const [checked, setChecked] = useState(false);
      return (
        <>
          <Checkbox
            checked={checked}
            onChange={(event) => {
              change(event.target.checked);
              setChecked(event.target.checked);
            }}
          >
            启用评论
          </Checkbox>
          <Checkbox disabled>禁用项</Checkbox>
        </>
      );
    }
    await render(<Toggles />);
    const inputs = [...document.querySelectorAll('input')];
    const labels = [...document.querySelectorAll('label')];
    expect(labels.map((label) => label.control)).toEqual(inputs);
    await act(() => labels[0].click());
    expect(inputs[0].checked).toBe(true);
    expect(change).toHaveBeenCalledWith(true);
    await act(() => labels[1].click());
    expect(inputs[1].checked).toBe(false);
    expect(change).toHaveBeenCalledTimes(1);
  });

  it('普通按钮不会隐式提交表单，提交按钮与禁用行为仍遵循原生语义', async () => {
    const submit = vi.fn();
    const action = vi.fn();
    await render(
      <form
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <Btn onClick={action}>操作</Btn>
        <Btn type="submit">保存</Btn>
        <Btn disabled onClick={action}>
          等待中
        </Btn>
      </form>,
    );
    const buttons = [...document.querySelectorAll('button')];
    await act(() => {
      buttons[0].click();
      buttons[2].click();
    });
    expect(action).toHaveBeenCalledTimes(1);
    expect(submit).not.toHaveBeenCalled();
    await act(() => buttons[1].click());
    expect(submit).toHaveBeenCalledTimes(1);
  });

  it('仅图标按钮有可访问名称，装饰图标不会重复读出', async () => {
    const remove = vi.fn();
    await render(<IconButton label="删除照片" icon={<IconTrash size={16} />} onClick={remove} />);
    const button = document.querySelector('button')!;
    expect(button.getAttribute('aria-label')).toBe('删除照片');
    expect(button.title).toBe('删除照片');
    expect(button.querySelector('svg')!.closest('[aria-hidden="true"]')).not.toBeNull();
    await act(() => button.click());
    expect(remove).toHaveBeenCalledTimes(1);
  });

  it('小图标按钮统一使用 28px，默认图标按钮仍为 36px', async () => {
    await render(
      <>
        <IconButton label="默认按钮" icon={<IconTrash size={16} />} />
        <IconButton label="小按钮" size="sm" icon={<IconTrash size={16} />} />
      </>,
    );
    const buttons = [...document.querySelectorAll('button')];
    expect(buttons[0].className).toContain('h-9 w-9 p-0');
    expect(buttons[1].className).toContain('h-7 w-7 p-0');
  });
});
