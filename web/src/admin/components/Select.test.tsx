// @vitest-environment jsdom
import { act, createRef, useState } from 'react';
import type { ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Field, Select } from './ui';

let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  document.body.innerHTML = '<button id="outside">Outside</button><div id="root"></div>';
  root = createRoot(document.getElementById('root')!);
});
afterEach(async () => {
  await act(() => root.unmount());
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
async function render(element: ReactNode) {
  await act(() => root.render(element));
}
function trigger() {
  return document.querySelector<HTMLButtonElement>('[role="combobox"]')!;
}
function option(label: string) {
  return [...document.querySelectorAll<HTMLElement>('[role="option"]')].find(
    (row) => row.textContent?.trim() === label,
  )!;
}
function listbox() {
  return document.querySelector<HTMLElement>('[role="listbox"]');
}
async function open() {
  await act(() => {
    trigger().focus();
    trigger().click();
  });
}
async function choose(label: string) {
  await open();
  await act(() => option(label).click());
}
async function key(value: string) {
  const event = new KeyboardEvent('keydown', { key: value, bubbles: true, cancelable: true });
  await act(() => trigger().dispatchEvent(event));
  return event;
}
function active() {
  return document.getElementById(trigger().getAttribute('aria-activedescendant')!);
}
const items = [
  <option key="a" value="a">
    Alpha
  </option>,
  <option key="b" value="b">
    Beta
  </option>,
  <option key="g" value="g">
    Gamma
  </option>,
];

describe('自定义选择框', () => {
  it('Field 标签关联可见触发器，错误和说明透传，不暴露第二个焦点控件', async () => {
    const nativeRef = createRef<HTMLSelectElement>();
    await render(
      <Field label="分类" hint="选择公开分类" error="必须选择分类">
        <Select ref={nativeRef} id="category" name="category" defaultValue="b" aria-describedby="external">
          {items}
        </Select>
      </Field>,
    );
    expect(document.querySelector('label')?.control).toBe(trigger());
    expect(trigger().id).toBe('category');
    expect(document.querySelectorAll('#category')).toHaveLength(1);
    expect(trigger().textContent).toContain('Beta');
    expect(trigger().getAttribute('aria-invalid')).toBe('true');
    const described = trigger().getAttribute('aria-describedby')!.split(' ');
    expect(described[0]).toBe('external');
    expect(described.slice(1).map((id) => document.getElementById(id)?.textContent)).toEqual([
      '选择公开分类',
      '必须选择分类',
    ]);
    expect(nativeRef.current).toBe(document.querySelector('select'));
    expect(nativeRef.current?.name).toBe('category');
    expect(nativeRef.current?.tabIndex).toBe(-1);
    expect(nativeRef.current?.getAttribute('aria-hidden')).toBe('true');
    expect(trigger().type).toBe('button');
  });

  it('真实 UI 选择同时更新回调、原生 change、ref 和 FormData', async () => {
    const change = vi.fn(),
      nativeChange = vi.fn();
    const ref = createRef<HTMLSelectElement>();
    await render(
      <form>
        <Select
          ref={ref}
          name="category"
          defaultValue="a"
          onChange={(event) => change(event.target.value, event.currentTarget.value)}
        >
          {items}
        </Select>
      </form>,
    );
    ref.current!.addEventListener('change', nativeChange);
    await choose('Beta');
    expect(change).toHaveBeenCalledExactlyOnceWith('b', 'b');
    expect(nativeChange).toHaveBeenCalledOnce();
    expect(ref.current?.value).toBe('b');
    expect(new FormData(document.querySelector('form')!).get('category')).toBe('b');
    expect(trigger().textContent).toContain('Beta');
    expect(trigger().getAttribute('aria-expanded')).toBe('false');
    expect(listbox()).toBeNull();
    expect(document.activeElement).toBe(trigger());
  });

  it('受控状态由父组件更新，外部更新也同步可见标签和提交值', async () => {
    function Controlled() {
      const [value, setValue] = useState('a');
      return (
        <form>
          <Select name="category" value={value} onChange={(event) => setValue(event.target.value)}>
            {items}
          </Select>
          <button type="button" onClick={() => setValue('g')}>
            External
          </button>
        </form>
      );
    }
    await render(<Controlled />);
    await choose('Beta');
    expect(trigger().textContent).toContain('Beta');
    const external = [...document.querySelectorAll('button')].find((button) => button.textContent === 'External')!;
    await act(() => external.click());
    expect(trigger().textContent).toContain('Gamma');
    expect(new FormData(document.querySelector('form')!).get('category')).toBe('g');
  });

  it('受控值暂不在列表时仍能选择唯一有效项，不被 native fallback 吞掉 change', async () => {
    const change = vi.fn();
    function Controlled() {
      const [value, setValue] = useState('missing');
      return (
        <form>
          <Select
            name="category"
            value={value}
            onChange={(event) => {
              change(event.target.value);
              setValue(event.target.value);
            }}
          >
            <option value="a">Alpha</option>
          </Select>
        </form>
      );
    }
    await render(<Controlled />);
    await choose('Alpha');
    expect(change).toHaveBeenCalledExactlyOnceWith('a');
    expect(trigger().textContent).toContain('Alpha');
    expect(new FormData(document.querySelector('form')!).get('category')).toBe('a');
  });

  it('非受控表单 reset 恢复 defaultValue，不额外发出 change', async () => {
    const change = vi.fn();
    await render(
      <form>
        <Select name="category" defaultValue="b" onChange={change}>
          {items}
        </Select>
      </form>,
    );
    await choose('Gamma');
    await act(() => document.querySelector('form')!.reset());
    expect(trigger().textContent).toContain('Beta');
    expect(new FormData(document.querySelector('form')!).get('category')).toBe('b');
    expect(change).toHaveBeenCalledOnce();
  });

  it('受控表单 reset 不让原生桥与父组件当前值分离', async () => {
    function Controlled() {
      const [value, setValue] = useState('a');
      return (
        <form>
          <Select name="category" value={value} onChange={(event) => setValue(event.target.value)}>
            {items}
          </Select>
        </form>
      );
    }
    await render(<Controlled />);
    await choose('Beta');
    await act(() => document.querySelector('form')!.reset());
    expect(trigger().textContent).toContain('Beta');
    expect(new FormData(document.querySelector('form')!).get('category')).toBe('b');
  });

  it.each(['prop', 'fieldset'])('父级禁用（%s）时不能展开或提交该值', async (kind) => {
    const change = vi.fn();
    await render(
      <form>
        <fieldset disabled={kind === 'fieldset'}>
          <Select disabled={kind === 'prop'} name="category" defaultValue="a" onChange={change}>
            {items}
          </Select>
        </fieldset>
      </form>,
    );
    await open();
    expect(listbox()).toBeNull();
    expect(change).not.toHaveBeenCalled();
    expect(trigger().matches(':disabled')).toBe(true);
    expect(new FormData(document.querySelector('form')!).has('category')).toBe(false);
  });

  it('禁用选项和禁用分组不能选择，键盘略过它们', async () => {
    const change = vi.fn();
    await render(
      <Select defaultValue="a" onChange={change}>
        <option value="a">Alpha</option>
        <option value="b" disabled>
          Beta
        </option>
        <optgroup label="Locked" disabled>
          <option value="c">Closed</option>
        </optgroup>
        <option value="g">Gamma</option>
      </Select>,
    );
    await open();
    expect(option('Beta').getAttribute('aria-disabled')).toBe('true');
    expect(option('Closed').getAttribute('aria-disabled')).toBe('true');
    await act(() => {
      option('Beta').click();
      option('Closed').click();
    });
    expect(change).not.toHaveBeenCalled();
    expect(trigger().textContent).toContain('Alpha');
    await key('ArrowDown');
    expect(active()?.textContent).toContain('Gamma');
    await key('Enter');
    expect(change).toHaveBeenCalledOnce();
    expect(trigger().textContent).toContain('Gamma');
  });

  it('菜单展开后父级 fieldset 禁用，立即关闭菜单而不更改值', async () => {
    const change = vi.fn();
    await render(
      <fieldset>
        <Select defaultValue="a" onChange={change}>
          {items}
        </Select>
      </fieldset>,
    );
    await open();
    expect(listbox()).not.toBeNull();
    await render(
      <fieldset disabled>
        <Select defaultValue="a" onChange={change}>
          {items}
        </Select>
      </fieldset>,
    );
    expect(listbox()).toBeNull();
    expect(trigger().matches(':disabled')).toBe(true);
    expect(change).not.toHaveBeenCalled();
  });

  it('Arrow/Home/End 移动 active，但只有确认时改变 selected 与表单', async () => {
    const change = vi.fn();
    await render(
      <Select defaultValue="b" onChange={change}>
        {items}
      </Select>,
    );
    trigger().focus();
    await open();
    expect(trigger().getAttribute('aria-controls')).toBe(listbox()?.id);
    expect(option('Beta').getAttribute('aria-selected')).toBe('true');
    await key('ArrowDown');
    expect(active()?.textContent).toContain('Gamma');
    expect(option('Beta').getAttribute('aria-selected')).toBe('true');
    expect(change).not.toHaveBeenCalled();
    await key('Home');
    expect(active()?.textContent).toContain('Alpha');
    await key('End');
    expect(active()?.textContent).toContain('Gamma');
    await key('ArrowUp');
    expect(active()?.textContent).toContain('Beta');
    await key('Home');
    await key('Enter');
    expect(trigger().textContent).toContain('Alpha');
    expect(change).toHaveBeenCalledOnce();
    expect(trigger().getAttribute('aria-activedescendant')).toBeNull();
  });

  it('Escape 丢弃待选项，Tab 确认但不阻止浏览器移焦', async () => {
    const change = vi.fn();
    await render(
      <Select defaultValue="a" onChange={change}>
        {items}
      </Select>,
    );
    await open();
    await key('End');
    await key('Escape');
    expect(listbox()).toBeNull();
    expect(trigger().textContent).toContain('Alpha');
    expect(change).not.toHaveBeenCalled();
    await open();
    await key('End');
    expect((await key('Tab')).defaultPrevented).toBe(false);
    expect(listbox()).toBeNull();
    expect(trigger().textContent).toContain('Gamma');
    expect(change).toHaveBeenCalledOnce();
  });

  it('可用字母连续搜索选项，再用 Enter 确认', async () => {
    await render(<Select defaultValue="a">{items}</Select>);
    await open();
    await key('g');
    await key('a');
    expect(active()?.textContent).toContain('Gamma');
    await key('Enter');
    expect(trigger().textContent).toContain('Gamma');
  });

  it('展开时选项重排保持 active 的值，Enter 不误选同索引的其它项', async () => {
    const change = vi.fn();
    await render(
      <Select defaultValue="a" onChange={(event) => change(event.target.value)}>
        {items}
      </Select>,
    );
    await open();
    await key('ArrowDown');
    expect(active()?.textContent).toContain('Beta');
    await render(
      <Select defaultValue="a" onChange={(event) => change(event.target.value)}>
        {[items[2], items[0], items[1]]}
      </Select>,
    );
    expect(active()?.textContent).toContain('Beta');
    await key('Enter');
    expect(change).toHaveBeenCalledExactlyOnceWith('b');
    expect(trigger().textContent).toContain('Beta');
  });

  it('required 原生校验失败时聚焦可见触发器，选中后表单有效', async () => {
    await render(
      <form>
        <Field label="分类">
          <Select name="category" required defaultValue="">
            <option value="">请选择</option>
            <option value="a">Alpha</option>
          </Select>
        </Field>
      </form>,
    );
    let valid = true;
    await act(() => {
      valid = document.querySelector('form')!.checkValidity();
    });
    expect(valid).toBe(false);
    expect(document.activeElement).toBe(trigger());
    await choose('Alpha');
    expect(document.querySelector('form')!.checkValidity()).toBe(true);
  });

  it('外部更新为有效值会清除先前的 required 错误', async () => {
    const form = (value: string) => (
      <form>
        <Select name="category" value={value} required>
          <option value="">请选择</option>
          <option value="a">Alpha</option>
        </Select>
      </form>
    );
    await render(form(''));
    await act(() => {
      document.querySelector('form')!.checkValidity();
    });
    expect(trigger().getAttribute('aria-invalid')).toBe('true');
    expect(document.querySelector('[role="alert"]')).not.toBeNull();
    await render(form('a'));
    expect(document.querySelector('form')!.checkValidity()).toBe(true);
    expect(trigger().getAttribute('aria-invalid')).not.toBe('true');
    expect(document.querySelector('[role="alert"]')).toBeNull();
  });

  it('聚焦和离开一次只产生一次父表单 focus/blur 事件', async () => {
    const formFocus = vi.fn(),
      formBlur = vi.fn(),
      selectFocus = vi.fn(),
      selectBlur = vi.fn();
    await render(
      <form onFocus={formFocus} onBlur={formBlur}>
        <Select defaultValue="a" onFocus={selectFocus} onBlur={selectBlur}>
          {items}
        </Select>
      </form>,
    );
    await act(() => trigger().focus());
    expect(selectFocus).toHaveBeenCalledOnce();
    expect(formFocus).toHaveBeenCalledOnce();
    await act(() => document.getElementById('outside')!.focus());
    expect(selectBlur).toHaveBeenCalledOnce();
    expect(formBlur).toHaveBeenCalledOnce();
  });

  it('空列表不提交虚构值，外部点击关闭弹层且不困住焦点', async () => {
    const change = vi.fn();
    await render(
      <form>
        <Select name="empty" onChange={change} />
      </form>,
    );
    await open();
    expect(document.querySelectorAll('[role="option"]')).toHaveLength(0);
    await key('ArrowDown');
    await key('Enter');
    expect(change).not.toHaveBeenCalled();
    expect(new FormData(document.querySelector('form')!).get('empty')).not.toBeTruthy();
    await render(<Select defaultValue="a">{items}</Select>);
    await open();
    expect(listbox()).not.toBeNull();
    const outside = document.getElementById('outside')!;
    await act(() => outside.dispatchEvent(new Event('pointerdown', { bubbles: true })));
    expect(listbox()).toBeNull();
    await act(() => outside.focus());
    expect(document.activeElement).toBe(outside);
  });

  it('popup 使用 portal 避免父级裁切，在窄视口右下方收缩并向上展开', async () => {
    const viewport = Object.assign(new EventTarget(), { offsetLeft: 0, offsetTop: 0, width: 320, height: 640 });
    vi.stubGlobal('visualViewport', viewport);
    await render(
      <div style={{ overflow: 'hidden', height: 20 }}>
        <Select defaultValue="a">{items}</Select>
      </div>,
    );
    vi.spyOn(trigger(), 'getBoundingClientRect').mockReturnValue(new DOMRect(300, 600, 220, 32));
    await open();
    const popup = listbox()!;
    expect(document.getElementById('root')?.contains(popup)).toBe(false);
    expect(popup.parentElement).toBe(document.body);
    expect(popup.style.position).toBe('fixed');
    expect(popup.style.visibility).toBe('visible');
    const left = Number.parseFloat(popup.style.left),
      width = Number.parseFloat(popup.style.width);
    expect(left).toBeGreaterThanOrEqual(8);
    expect(left + width).toBeLessThanOrEqual(312);
    expect(Number.parseFloat(popup.style.top)).toBeLessThan(600);
    expect(Number.parseFloat(popup.style.maxHeight)).toBeLessThanOrEqual(280);
  });
});
