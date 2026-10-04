import type { ReactNode } from 'react';

/** 公开站页面骨架。v1 无客户端 JS：纯静态 HTML + CSS。 */
export function Layout({ children }: { children: ReactNode }) {
  return (
    <div className="min-h-screen bg-white font-sans text-neutral-900 antialiased dark:bg-neutral-950 dark:text-neutral-100">
      <header className="border-b border-neutral-200 dark:border-neutral-800">
        <div className="mx-auto max-w-3xl px-4 py-4">
          <a href="/" className="text-xl font-bold tracking-tight">
            monoblog
          </a>
        </div>
      </header>
      <main className="mx-auto max-w-3xl px-4 py-8">{children}</main>
      <footer className="border-t border-neutral-200 dark:border-neutral-800">
        <div className="mx-auto max-w-3xl px-4 py-6 text-sm text-neutral-500">
          monoblog · 静态站点
        </div>
      </footer>
    </div>
  );
}
