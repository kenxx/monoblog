import { useEffect, useId, useImperativeHandle, useLayoutEffect, useRef, useState } from 'react';
import type { ChangeEvent, ComponentPropsWithRef, KeyboardEvent, SyntheticEvent } from 'react';
import { createPortal } from 'react-dom';
import { IconCheck, IconChevronDown } from '@tabler/icons-react';
import { controlClassName } from './control-styles';
import { useSelectPosition } from './useSelectPosition';

/** 单选 API 保留原生表单桥；只有可见组合框参与焦点和读屏。 */
export type SelectProps = Omit<ComponentPropsWithRef<'select'>, 'multiple' | 'size'> & {
  error?: boolean;
  multiple?: false;
  size?: 1;
};
interface Choice {
  value: string;
  label: string;
  disabled: boolean;
  group: string;
  groupStart: boolean;
}

function choices(select: HTMLSelectElement): Choice[] {
  return Array.from(select.options, (option, index) => {
    const parent = option.parentElement;
    const group = parent instanceof HTMLOptGroupElement ? parent : null;
    return {
      value: option.value,
      label: option.label,
      disabled: option.disabled || Boolean(group?.disabled),
      group: group?.label ?? '',
      groupStart: Boolean(group && (index === 0 || select.options[index - 1].parentElement !== parent)),
    };
  });
}

export function Select({
  ref,
  id,
  children,
  value,
  defaultValue,
  disabled = false,
  className = '',
  style,
  error = false,
  onChange,
  onInvalid,
  onFocus,
  onBlur,
  onKeyDown,
  autoFocus,
  tabIndex,
  ...rest
}: SelectProps) {
  const generatedId = useId();
  const controlId = id ?? generatedId;
  const listId = `${generatedId}-list`;
  const invalidId = `${generatedId}-invalid`;
  const native = useRef<HTMLSelectElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const popup = useRef<HTMLDivElement>(null);
  const [options, setOptions] = useState<Choice[]>([]);
  const [nativeValue, setNativeValue] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const [portalRoot, setPortalRoot] = useState<Element | null>(null);
  const [validation, setValidation] = useState('');
  const expanded = useRef(false);
  expanded.current = open;
  const snapshot = useRef({ options, active, open });
  snapshot.current = { options, active, open };
  const search = useRef({ text: '', time: 0 });
  // React 对不存在的受控值会回退到第一个选项，显示值必须与表单桥一致。
  const requested = value === undefined ? undefined : String(value);
  const currentValue =
    requested !== undefined && options.some((option) => option.value === requested) ? requested : nativeValue;
  const selected = options.findIndex((option) => option.value === currentValue);
  const enabled = options.flatMap((option, index) => (option.disabled ? [] : [index]));
  const position = useSelectPosition(open, trigger, popup);
  const invalid = error || Boolean(validation) || rest['aria-invalid'] === true || rest['aria-invalid'] === 'true';
  const current = useRef({ currentValue, controlled: value !== undefined });
  current.current = { currentValue, controlled: value !== undefined };
  useImperativeHandle(ref, () => native.current!, []);

  function isDisabled() {
    return disabled || Boolean(trigger.current?.matches(':disabled') || native.current?.matches(':disabled'));
  }
  function synchronize() {
    if (!native.current) return;
    const next = choices(native.current);
    setOptions((previous) => (JSON.stringify(previous) === JSON.stringify(next) ? previous : next));
    setNativeValue(native.current.value);
    if (native.current.validity.valid) setValidation('');
    if (snapshot.current.open) {
      const activeValue = snapshot.current.options[snapshot.current.active]?.value;
      const rebased =
        activeValue === undefined ? -1 : next.findIndex((option) => option.value === activeValue && !option.disabled);
      const selectedIndex = native.current.selectedIndex;
      setActive(
        rebased >= 0
          ? rebased
          : next[selectedIndex] && !next[selectedIndex].disabled
            ? selectedIndex
            : next.findIndex((option) => !option.disabled),
      );
    }
  }
  useLayoutEffect(synchronize, [children, value, defaultValue, disabled, rest.required]);
  useLayoutEffect(() => {
    if (autoFocus) trigger.current?.focus();
  }, [autoFocus]);
  useLayoutEffect(() => {
    if (open && isDisabled()) hide();
  });
  useEffect(() => {
    const form = native.current?.form;
    if (!form) return;
    let alive = true;
    function reset(event: Event) {
      queueMicrotask(() => {
        if (!alive || event.defaultPrevented || !native.current) return;
        if (current.current.controlled) native.current.value = current.current.currentValue;
        synchronize();
        setValidation('');
        hide();
      });
    }
    form.addEventListener('reset', reset);
    return () => {
      alive = false;
      form.removeEventListener('reset', reset);
    };
  }, [rest.form]);

  function hide() {
    expanded.current = false;
    setOpen(false);
  }
  function commit(index: number, focus = true) {
    const option = options[index];
    const select = native.current;
    if (isDisabled() || !select || !option || option.disabled) return;
    hide();
    if (select.selectedIndex !== index || (requested !== undefined && requested !== option.value)) {
      select.selectedIndex = index;
      select.dispatchEvent(new Event('change', { bubbles: true }));
    }
    if (focus) trigger.current?.focus();
  }
  function show(index = selected) {
    if (isDisabled()) return;
    setPortalRoot(trigger.current?.closest('[role="dialog"]') ?? document.body);
    setActive(enabled.includes(index) ? index : (enabled[0] ?? -1));
    search.current = { text: '', time: 0 };
    expanded.current = true;
    setOpen(true);
  }
  useEffect(() => {
    if (!open) return;
    function outside(event: PointerEvent) {
      if (
        event.target instanceof Node &&
        !trigger.current?.contains(event.target) &&
        !popup.current?.contains(event.target)
      ) {
        if (expanded.current) commit(active, false);
        hide();
      }
    }
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  });
  useLayoutEffect(() => {
    if (!open || active < 0) return;
    document.getElementById(`${listId}-option-${active}`)?.scrollIntoView?.({ block: 'nearest' });
  }, [active, open, listId]);

  function move(amount: number) {
    const position = enabled.indexOf(active);
    setActive(enabled[Math.max(0, Math.min(enabled.length - 1, position + amount))] ?? -1);
  }
  function typeahead(character: string) {
    const now = Date.now();
    const previous = now - search.current.time > 700 ? '' : search.current.text;
    const text = previous + character.toLocaleLowerCase();
    const repeating = [...text].every((letter) => letter === text[0]);
    const prefix = repeating ? text[0] : text;
    search.current = { text, time: now };
    const start = enabled.indexOf(open ? active : selected);
    const from = prefix.length > 1 ? Math.max(start, 0) : start + 1;
    const ordered = [...enabled.slice(from), ...enabled.slice(0, from)];
    const match = ordered.find((index) => options[index].label.trim().toLocaleLowerCase().startsWith(prefix));
    if (match !== undefined) setActive(match);
  }
  /** 保留调用者的原生 target/currentTarget，阻止重复 DOM 事件穿透弹窗。 */
  function forward<T extends SyntheticEvent<HTMLSelectElement>>(event: SyntheticEvent, callback?: (event: T) => void) {
    if (!callback || !native.current) return;
    const proxy = Object.create(event) as T;
    Object.defineProperties(proxy, {
      target: { value: native.current },
      currentTarget: { value: native.current },
      preventDefault: { value: () => event.preventDefault() },
      stopPropagation: { value: () => event.stopPropagation() },
    });
    callback(proxy);
  }
  function keyboard(event: KeyboardEvent<HTMLButtonElement>) {
    forward(event, onKeyDown);
    if (isDisabled() || event.nativeEvent.isComposing || event.defaultPrevented) return;
    if (event.key === 'Tab') {
      if (open) {
        commit(active, false);
        hide();
      }
      return;
    }
    if (event.key === 'Escape') {
      if (open) {
        event.preventDefault();
        event.stopPropagation();
        hide();
      }
      return;
    }
    if (event.key === 'ArrowUp' && event.altKey && open) {
      event.preventDefault();
      commit(active);
      return;
    }
    if (['Enter', ' '].includes(event.key)) {
      event.preventDefault();
      if (open) {
        commit(active);
        hide();
      } else show();
      return;
    }
    if (['ArrowDown', 'ArrowUp', 'Home', 'End', 'PageDown', 'PageUp'].includes(event.key)) {
      event.preventDefault();
      if (!open) show();
      if (event.key === 'Home' || (!open && event.key === 'ArrowUp')) setActive(enabled[0] ?? -1);
      else if (event.key === 'End') setActive(enabled.at(-1) ?? -1);
      else if (open)
        move(event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : event.key === 'PageDown' ? 10 : -10);
      return;
    }
    if (event.key.length === 1 && !event.altKey && !event.ctrlKey && !event.metaKey) {
      event.preventDefault();
      if (!open) show();
      typeahead(event.key);
    }
  }
  function change(event: ChangeEvent<HTMLSelectElement>) {
    setNativeValue(event.currentTarget.value);
    setValidation('');
    onChange?.(event);
  }
  const aria = Object.fromEntries(
    Object.entries(rest).filter(([key]) => key.startsWith('aria-') || key.startsWith('data-')),
  );
  const description = [rest['aria-describedby'], validation ? invalidId : ''].filter(Boolean).join(' ') || undefined;

  return (
    <>
      <select
        {...rest}
        ref={native}
        value={value}
        defaultValue={defaultValue}
        disabled={disabled}
        aria-hidden="true"
        tabIndex={-1}
        onChange={change}
        onKeyDown={onKeyDown}
        onFocus={onFocus}
        onBlur={onBlur}
        onInvalid={(event) => {
          event.preventDefault();
          setValidation(event.currentTarget.validationMessage || '请选择一项');
          trigger.current?.focus();
          onInvalid?.(event);
        }}
        style={{
          position: 'absolute',
          width: 1,
          height: 1,
          padding: 0,
          margin: -1,
          border: 0,
          overflow: 'hidden',
          clipPath: 'inset(50%)',
          opacity: 0,
          pointerEvents: 'none',
        }}
      >
        {children}
      </select>
      <button
        {...aria}
        ref={trigger}
        id={controlId}
        type="button"
        role="combobox"
        disabled={disabled}
        form={rest.form}
        tabIndex={tabIndex}
        title={rest.title}
        style={style}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listId}
        aria-activedescendant={open && active >= 0 ? `${listId}-option-${active}` : undefined}
        aria-required={rest.required || undefined}
        aria-invalid={invalid || undefined}
        aria-describedby={description}
        className={controlClassName(
          invalid,
          `flex h-9 items-center justify-between gap-2 text-left transition-colors hover:border-neutral-400 ${className}`,
        )}
        onClick={() => {
          if (isDisabled()) return;
          if (open) hide();
          else show();
        }}
        onKeyDown={keyboard}
        onFocus={(event) => forward(event, onFocus)}
        onBlur={(event) => {
          if (expanded.current) {
            commit(active, false);
            hide();
          }
          forward(event, onBlur);
        }}
      >
        <span className={`min-w-0 flex-1 truncate ${selected < 0 ? 'text-neutral-400' : ''}`}>
          {options[selected]?.label || '请选择'}
        </span>
        <IconChevronDown
          size={16}
          aria-hidden="true"
          className={`shrink-0 text-neutral-500 transition-transform ${open ? 'rotate-180' : ''}`}
        />
      </button>
      {validation && (
        <p id={invalidId} role="alert" className="mt-1 text-sm text-red-600">
          {validation}
        </p>
      )}
      {open &&
        portalRoot &&
        createPortal(
          <div
            ref={popup}
            id={listId}
            role="listbox"
            aria-label={rest['aria-label']}
            aria-labelledby={rest['aria-labelledby'] || (!rest['aria-label'] ? controlId : undefined)}
            style={position}
            className="z-50 overflow-y-auto overscroll-contain rounded-lg border border-neutral-200 bg-white p-1 shadow-lg"
            onPointerDown={(event) => event.preventDefault()}
            onMouseDown={(event) => event.preventDefault()}
          >
            {options.length === 0 && <p className="px-3 py-2 text-sm text-neutral-500">暂无选项</p>}
            {options.map((option, index) => (
              <div key={index}>
                {option.groupStart && (
                  <p role="presentation" className="px-3 pb-1 pt-2 text-xs font-medium text-neutral-500">
                    {option.group}
                  </p>
                )}
                <div
                  id={`${listId}-option-${index}`}
                  role="option"
                  aria-selected={index === selected}
                  aria-disabled={option.disabled || undefined}
                  className={`flex min-h-9 cursor-pointer items-center gap-2 rounded-md px-3 py-2 text-sm ${
                    option.disabled
                      ? 'cursor-not-allowed text-neutral-400'
                      : index === active
                        ? 'bg-neutral-100 text-neutral-900'
                        : 'text-neutral-700 hover:bg-neutral-50'
                  }`}
                  onPointerMove={() => {
                    if (!option.disabled) setActive(index);
                  }}
                  onClick={() => commit(index)}
                >
                  <span className="min-w-0 flex-1 break-words">{option.label}</span>
                  {index === selected && (
                    <IconCheck size={16} aria-hidden="true" className="shrink-0 text-neutral-900" />
                  )}
                </div>
              </div>
            ))}
          </div>,
          portalRoot,
        )}
    </>
  );
}
