import { useEffect, useId, useRef } from 'react';
import { createPortal } from 'react-dom';
import type { CSSProperties, ReactNode } from 'react';
import { IconX } from '@tabler/icons-react';
import { IconButton } from './ui';

const modalStack: symbol[] = [];
let previousOverflow = '';

/** 同一层的弹窗共享焦点圈、Escape 和返回焦点，避免各页面重复实现。 */
export function Dialog({
  title,
  children,
  onClose,
  className = '',
  bottomInset = 0,
  open = true,
  placement = 'center',
  id,
}: {
  title: string;
  children: ReactNode;
  onClose: () => void;
  className?: string;
  bottomInset?: number;
  open?: boolean;
  placement?: 'center' | 'right';
  id?: string;
}) {
  const titleId = useId();
  const panel = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    if (!open) return;
    const token = Symbol('dialog');
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (modalStack.length === 0) previousOverflow = document.body.style.overflow;
    modalStack.push(token);
    document.body.style.overflow = 'hidden';
    panel.current?.focus();
    function keyboard(event: KeyboardEvent) {
      // 内层弹出的选择菜单先消费 Escape，下一次才关闭整个弹窗。
      if (event.defaultPrevented || modalStack.at(-1) !== token) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        close.current();
        return;
      }
      if (event.key !== 'Tab') return;
      const focusable = [
        ...(panel.current?.querySelectorAll<HTMLElement>(
          'button:not(:disabled),input:not(:disabled),select:not(:disabled),textarea:not(:disabled),a[href],math-field,[tabindex="0"]',
        ) ?? []),
      ].filter((node) => !node.closest('[hidden],[inert],[aria-hidden="true"]') && !node.matches(':disabled'));
      const first = focusable[0],
        last = focusable.at(-1);
      if (!first) {
        event.preventDefault();
        panel.current?.focus();
      } else if (event.shiftKey && (document.activeElement === first || document.activeElement === panel.current)) {
        event.preventDefault();
        last?.focus();
      } else if (!event.shiftKey && (document.activeElement === last || document.activeElement === panel.current)) {
        event.preventDefault();
        first.focus();
      }
    }
    document.addEventListener('keydown', keyboard);
    return () => {
      document.removeEventListener('keydown', keyboard);
      const index = modalStack.indexOf(token);
      if (index >= 0) modalStack.splice(index, 1);
      if (modalStack.length === 0) document.body.style.overflow = previousOverflow;
      // 提交后编辑器可能已主动恢复光标；只在焦点仍属于弹窗时返回触发器。
      if (
        previous?.isConnected &&
        (document.activeElement === document.body || panel.current?.contains(document.activeElement))
      )
        previous.focus();
    };
  }, [open]);
  const drawer = placement === 'right';
  return createPortal(
    <div
      hidden={!open}
      inert={!open}
      className={`fixed inset-0 z-40 flex bg-neutral-950/35 backdrop-blur-sm ${drawer ? 'justify-end' : 'items-center justify-center p-4'}`}
      style={
        {
          ...(!open ? { display: 'none' } : {}),
          ...(bottomInset ? { paddingBottom: bottomInset + 16 } : {}),
        } as CSSProperties
      }
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        ref={panel}
        id={id}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        style={bottomInset ? { maxHeight: `calc(90dvh - ${bottomInset}px)` } : undefined}
        className={`w-full overflow-y-auto bg-white p-5 shadow-xl focus:outline-none ${drawer ? 'h-dvh max-w-md' : 'max-h-[90dvh] max-w-2xl rounded-xl border border-neutral-200'} ${className}`}
      >
        <div
          className={`mb-4 flex items-center justify-between gap-3 ${drawer ? 'sticky top-0 z-10 -mt-5 bg-white py-4' : ''}`}
        >
          <h2 id={titleId} className="text-lg font-semibold">
            {title}
          </h2>
          <IconButton label="关闭弹窗" icon={<IconX size={18} />} onClick={onClose} />
        </div>
        {children}
      </div>
    </div>,
    document.body,
  );
}
