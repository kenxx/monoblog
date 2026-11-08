import type { ComponentPropsWithRef } from 'react';

/** 管理列表共用容器和行样式；分隔线属于列表项边框，随后台主题切换。 */
export function List({ className = '', ...props }: ComponentPropsWithRef<'ul'>) {
  return <ul {...props} className={`overflow-hidden rounded-xl border border-neutral-200/70 bg-white ${className}`} />;
}

export function ListItem({
  compact = false,
  className = '',
  ...props
}: ComponentPropsWithRef<'li'> & { compact?: boolean }) {
  return (
    <li
      {...props}
      className={`border-t border-neutral-200/70 px-4 first:border-t-0 transition-colors hover:bg-neutral-50/70 ${compact ? 'py-2' : 'py-3'} ${className}`}
    />
  );
}
