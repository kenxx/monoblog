import { useEffect, useRef } from 'react';
import type { ReactNode } from 'react';
import { Dialog } from './Dialog';
import { Btn, ErrorText } from './ui';

/** 新建操作统一用表单弹窗，提交期间保留输入并阻止关闭。 */
export function CreationDialog({
  title,
  open,
  onClose,
  busy,
  onSubmit,
  submitLabel,
  error = '',
  children,
}: {
  title: string;
  open: boolean;
  onClose: () => void;
  busy: boolean;
  onSubmit: () => void;
  submitLabel: string;
  error?: string;
  children: ReactNode;
}) {
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (open) {
      const panel = form.current?.closest<HTMLElement>('[role="dialog"]');
      if (panel) panel.scrollTop = 0;
      form.current?.querySelector<HTMLInputElement>('input:not(:disabled)')?.focus({ preventScroll: true });
    }
  }, [open]);
  const close = () => {
    if (!busy) onClose();
  };
  return (
    <Dialog title={title} open={open} onClose={close} className="sm:max-w-md">
      <form
        ref={form}
        onSubmit={(event) => {
          event.preventDefault();
          if (!busy) onSubmit();
        }}
      >
        <fieldset disabled={busy} className="space-y-4">
          {children}
          <ErrorText message={error} />
          <div className="flex items-center justify-end gap-2 pt-1">
            <Btn disabled={busy} onClick={close}>
              取消
            </Btn>
            <Btn type="submit" variant="primary" disabled={busy}>
              {submitLabel}
            </Btn>
          </div>
        </fieldset>
      </form>
    </Dialog>
  );
}
