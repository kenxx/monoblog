/** 后台共用的小组件：按钮、表单行、错误提示。 */
import type { ButtonHTMLAttributes, ReactNode } from 'react';

type BtnProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'primary' | 'secondary' | 'danger' | 'ghost';
};

export function Btn({ variant = 'secondary', className = '', ...rest }: BtnProps) {
  const base =
    'inline-flex items-center justify-center gap-1 rounded px-3 py-1.5 text-sm transition-colors disabled:cursor-not-allowed disabled:opacity-50';
  const styles: Record<string, string> = {
    primary: 'bg-neutral-900 text-white hover:bg-neutral-700',
    secondary: 'border border-neutral-300 bg-white text-neutral-700 hover:bg-neutral-100',
    danger: 'border border-red-200 bg-white text-red-600 hover:bg-red-50',
    ghost: 'text-neutral-500 hover:text-neutral-900 hover:underline',
  };
  return <button className={`${base} ${styles[variant]} ${className}`} {...rest} />;
}

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1 block text-sm font-medium text-neutral-700">{label}</span>
      {children}
    </label>
  );
}

export const inputCls =
  'w-full rounded border border-neutral-300 bg-white px-3 py-1.5 text-sm focus:border-neutral-500 focus:outline-none';

export function ErrorText({ message }: { message: string }) {
  if (!message) return null;
  return <p className="text-sm text-red-600">{message}</p>;
}

export function EmptyState({ text }: { text: string }) {
  return <p className="py-8 text-center text-sm text-neutral-500">{text}</p>;
}
