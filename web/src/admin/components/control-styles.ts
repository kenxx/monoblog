/** 输入框、选择框和文本区域共享边框、焦点、禁用与错误状态。 */
export const inputCls =
  'w-full rounded-md border border-neutral-300 bg-white px-3 py-1.5 text-sm text-neutral-900 placeholder:text-neutral-400 focus:border-neutral-500 focus:outline-none focus:ring-2 focus:ring-neutral-200 disabled:cursor-not-allowed disabled:bg-neutral-100 disabled:text-neutral-500';

export const inputButtonGroupCls =
  'flex h-9 min-w-0 items-stretch overflow-hidden rounded-md border border-neutral-300 bg-white focus-within:border-neutral-500 focus-within:ring-2 focus-within:ring-neutral-200 has-[input:disabled]:bg-neutral-100 [&>input]:h-full [&>input]:min-w-0 [&>input]:flex-1 [&>input]:rounded-none [&>input]:border-0 [&>input]:focus:ring-0 [&>button]:h-full [&>button]:rounded-none [&>button]:border-0 [&>button]:border-l [&>button]:border-neutral-200 [&>button]:focus-visible:ring-inset [&>button]:focus-visible:ring-offset-0';

export function controlClassName(invalid: boolean, className = '') {
  return `${inputCls} ${invalid ? 'border-red-500 focus:border-red-500 focus:ring-red-100' : ''} ${className}`;
}
