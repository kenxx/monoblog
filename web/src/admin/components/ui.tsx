/** 后台共用控件；保留原生表单行为和可访问名称。 */
import { cloneElement, isValidElement, useId } from 'react';
import type { ComponentPropsWithRef, ReactElement, ReactNode } from 'react';
import { controlClassName, inputButtonGroupCls } from './control-styles';
import { Select } from './Select';
export { inputCls } from './control-styles';
export { Select } from './Select';
export { List, ListItem } from './List';

type ButtonVariant = 'primary' | 'secondary' | 'danger' | 'ghost' | 'chip' | 'selected';
type ButtonSize = 'default' | 'sm' | 'icon' | 'icon-sm';
export type ButtonProps = ComponentPropsWithRef<'button'> & {
  variant?: ButtonVariant;
  size?: ButtonSize;
  icon?: ReactNode;
};

const buttonStyles: Record<ButtonVariant, string> = {
  primary: 'border-neutral-900 bg-neutral-900 text-white hover:border-neutral-700 hover:bg-neutral-700',
  secondary: 'border-neutral-300 bg-white text-neutral-700 hover:bg-neutral-100',
  danger: 'border-red-200 bg-white text-red-700 hover:bg-red-50',
  ghost: 'border-transparent bg-transparent text-neutral-600 hover:bg-neutral-100 hover:text-neutral-900',
  chip: 'border-neutral-200 bg-neutral-100 text-neutral-700 hover:bg-neutral-200',
  selected: 'border-neutral-900 bg-neutral-900 text-white hover:bg-neutral-700',
};

/** Link 等非 button 交互元素可复用样式，不嵌套按钮。 */
export function buttonClassName(variant: ButtonVariant = 'secondary', size: ButtonSize = 'default', className = '') {
  const shape = variant === 'chip' || variant === 'selected' ? 'rounded-full' : 'rounded-md';
  const dimensions =
    size === 'icon'
      ? 'h-9 w-9 p-0'
      : size === 'icon-sm'
        ? 'h-7 w-7 p-0'
        : size === 'sm'
          ? 'min-h-7 px-2.5 py-1 text-xs'
          : 'min-h-9 px-3 py-1.5 text-sm';
  return `inline-flex shrink-0 items-center justify-center gap-2 border font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-neutral-400 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50 ${shape} ${dimensions} ${buttonStyles[variant]} ${className}`;
}

export function Button({
  variant = 'secondary',
  size = 'default',
  icon,
  children,
  className = '',
  type = 'button',
  ...rest
}: ButtonProps) {
  return (
    <button type={type} className={buttonClassName(variant, size, className)} {...rest}>
      {icon && (
        <span aria-hidden="true" className="inline-flex shrink-0">
          {icon}
        </span>
      )}
      {children}
    </button>
  );
}

export const Btn = Button;

export function IconButton({
  label,
  icon,
  title,
  size = 'default',
  ...rest
}: Omit<ButtonProps, 'children' | 'size'> & {
  label: string;
  icon: ReactNode;
  size?: 'default' | 'sm';
}) {
  return (
    <Button {...rest} size={size === 'sm' ? 'icon-sm' : 'icon'} icon={icon} aria-label={label} title={title ?? label} />
  );
}

type ControlError = { error?: boolean };

export function Input({ error = false, className = '', ...rest }: ComponentPropsWithRef<'input'> & ControlError) {
  const invalid = error || rest['aria-invalid'] === true || rest['aria-invalid'] === 'true';
  return (
    <input
      {...rest}
      aria-invalid={invalid || rest['aria-invalid']}
      className={controlClassName(invalid, `h-9 ${className}`)}
    />
  );
}

/** 输入与右侧操作共享边框和焦点状态，Field 用 htmlFor 关联其中的输入。 */
export function InputButtonGroup({ className = '', ...rest }: ComponentPropsWithRef<'div'>) {
  return (
    <div
      {...rest}
      className={`${inputButtonGroupCls} [&>button[role=combobox]]:min-w-0 [&>button[role=combobox]]:flex-1 [&>button[role=combobox]]:justify-between [&>button[role=combobox]]:border-l-0 [&>button[role=combobox]]:px-3 [&>button[role=combobox]]:focus:ring-0 ${className}`}
    />
  );
}

export function Textarea({ error = false, className = '', ...rest }: ComponentPropsWithRef<'textarea'> & ControlError) {
  const invalid = error || rest['aria-invalid'] === true || rest['aria-invalid'] === 'true';
  return (
    <textarea
      {...rest}
      aria-invalid={invalid || rest['aria-invalid']}
      className={controlClassName(invalid, `min-h-24 resize-y ${className}`)}
    />
  );
}

export function Checkbox({
  children,
  className = '',
  id,
  error = false,
  ...rest
}: Omit<ComponentPropsWithRef<'input'>, 'type'> & ControlError) {
  const generatedId = useId();
  const controlId = id ?? generatedId;
  const invalid = error || rest['aria-invalid'] === true || rest['aria-invalid'] === 'true';
  const colors = invalid
    ? 'border-red-500 accent-red-700 focus-visible:ring-red-300'
    : 'border-neutral-300 accent-neutral-900 focus-visible:ring-neutral-400';
  const input = (
    <input
      {...rest}
      id={controlId}
      type="checkbox"
      aria-invalid={invalid || rest['aria-invalid']}
      className={`peer h-4 w-4 shrink-0 rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50 ${colors} ${className}`}
    />
  );
  return children ? (
    <label htmlFor={controlId} className="inline-flex items-start gap-2 text-sm text-neutral-700">
      {input}
      <span className="peer-disabled:text-neutral-500">{children}</span>
    </label>
  ) : (
    input
  );
}

type FieldProps = {
  label: string;
  labelAction?: ReactNode;
  children: ReactNode;
  htmlFor?: string;
  hint?: ReactNode;
  error?: string;
  className?: string;
};
type FieldControlProps = { id?: string; 'aria-describedby'?: string; 'aria-invalid'?: boolean | 'true' | 'false' };

function isFieldControl(child: ReactNode): child is ReactElement<FieldControlProps> {
  if (!isValidElement<FieldControlProps>(child)) return false;
  return (
    child.type === Input ||
    child.type === Select ||
    child.type === Textarea ||
    child.type === Checkbox ||
    child.type === 'input' ||
    child.type === 'select' ||
    child.type === 'textarea'
  );
}

export function Field({ label, labelAction, children, htmlFor, hint, error, className = '' }: FieldProps) {
  const generatedId = useId();
  const control = isFieldControl(children) ? children : null;
  const controlId = htmlFor ?? control?.props.id ?? generatedId;
  const hintId = `${generatedId}-hint`;
  const errorId = `${generatedId}-error`;
  const describedBy =
    [control?.props['aria-describedby'], hint ? hintId : '', error ? errorId : ''].filter(Boolean).join(' ') ||
    undefined;
  const content = control
    ? cloneElement(control, {
        id: controlId,
        'aria-describedby': describedBy,
        'aria-invalid': error ? true : control.props['aria-invalid'],
      })
    : children;
  const labelClass = `${labelAction ? 'block' : 'mb-1 flex min-h-7 items-center'} text-sm font-medium text-neutral-700`;
  const labelElement =
    control || htmlFor ? (
      <label htmlFor={controlId} className={labelClass}>
        {label}
      </label>
    ) : (
      <span className={labelClass}>{label}</span>
    );
  return (
    <div className={className}>
      {labelAction ? (
        <div className="mb-1 flex min-h-7 items-center gap-1.5">
          {labelElement}
          {labelAction}
        </div>
      ) : (
        labelElement
      )}
      {content}
      {hint && (
        <p id={hintId} className="mt-1 text-xs text-neutral-500">
          {hint}
        </p>
      )}
      {error && (
        <p id={errorId} className="mt-1 text-sm text-red-600">
          {error}
        </p>
      )}
    </div>
  );
}

export function ErrorText({ message }: { message: string }) {
  if (!message) return null;
  return <p className="text-sm text-red-600">{message}</p>;
}

export function EmptyState({ text }: { text: string }) {
  return <p className="py-8 text-center text-sm text-neutral-500">{text}</p>;
}
