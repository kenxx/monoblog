import type { ReactNode } from 'react';
import { IconSearch } from '@tabler/icons-react';
import { Btn, Input } from './ui';
export { CreationDialog } from './CreationDialog';

/** 管理页共用标题、操作和筛选的结构，业务页只提供内容。 */
export function ManagementPage({
  title,
  count,
  description,
  actions,
  filters,
  children,
}: {
  title: string;
  count?: number;
  description?: string;
  actions?: ReactNode;
  filters?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="space-y-5">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2.5">
            <h1 className="text-xl font-semibold leading-7 tracking-tight">{title}</h1>
            {count !== undefined && (
              <span
                aria-label={`共 ${count} 条`}
                className="rounded-md bg-neutral-100 px-2 py-0.5 text-xs font-medium tabular-nums text-neutral-600"
              >
                {count}
              </span>
            )}
          </div>
          {description && <p className="mt-1 text-sm leading-5 text-neutral-500">{description}</p>}
        </div>
        {actions && <div className="ml-auto flex max-w-full flex-wrap items-center justify-end gap-2">{actions}</div>}
      </header>
      {filters && (
        <div className="flex flex-wrap items-center gap-3 rounded-xl border border-neutral-200/70 bg-white p-3">
          {filters}
        </div>
      )}
      <div className="space-y-3">{children}</div>
    </section>
  );
}

export function ManagementTabs<T extends string>({
  label,
  value,
  options,
  onChange,
  disabled = false,
}: {
  label: string;
  value: T;
  options: readonly { value: T; label: string; icon?: ReactNode }[];
  onChange: (value: T) => void;
  disabled?: boolean;
}) {
  return (
    <div
      role="group"
      aria-label={label}
      className="inline-flex h-9 max-w-full items-center gap-1 overflow-x-auto rounded-lg bg-neutral-100 p-1"
    >
      {options.map((option) => (
        <Btn
          key={option.value}
          size="sm"
          icon={option.icon}
          variant={value === option.value ? 'primary' : 'ghost'}
          aria-pressed={value === option.value}
          disabled={disabled}
          onClick={() => onChange(option.value)}
        >
          {option.label}
        </Btn>
      ))}
    </div>
  );
}

export function ManagementSearch({
  label,
  value,
  onChange,
  placeholder = '搜索…',
  disabled = false,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  disabled?: boolean;
}) {
  return (
    <div className="relative ml-auto w-full sm:w-64">
      <IconSearch
        size={16}
        aria-hidden="true"
        className="pointer-events-none absolute left-3 top-2.5 text-neutral-400"
      />
      <Input
        type="search"
        aria-label={label}
        value={value}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        className="pl-9"
      />
    </div>
  );
}

export function ManagementItemTitle({ children, className = '' }: { children: ReactNode; className?: string }) {
  return (
    <span className={`block truncate text-sm font-medium leading-6 text-neutral-900 ${className}`}>{children}</span>
  );
}

export function ManagementItemMeta({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <span className={`block text-xs leading-5 text-neutral-500 ${className}`}>{children}</span>;
}

export function ManagementRowActions({ children, className = '' }: { children: ReactNode; className?: string }) {
  return (
    <div className={`ml-auto flex shrink-0 flex-wrap items-center justify-end gap-1.5 ${className}`}>{children}</div>
  );
}
