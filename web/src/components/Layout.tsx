import type { ReactNode } from 'react';
import type { ContentPage, SiteInfo } from '../lib/content';

/**
 * 公开站页面骨架（MPA 多页静态）。
 *
 * 导航：首页 / 归档 / 相册 + 自定义导航页（按 navOrder）+ RSS。
 * 标题用 site.title、副标题用 site.subtitle（内容快照 v2 site 节）。
 *
 * 默认无客户端 JS；含表格 / 代码块 / 评论区的页面由 site.tsx 在
 * <head> 内单独注入渐进增强脚本（见 scripts/site.tsx）。
 */
export function Layout({
  site,
  navPages,
  children,
}: {
  site: SiteInfo;
  navPages: ContentPage[];
  children: ReactNode;
}) {
  const ordered = [...navPages].sort((a, b) => a.navOrder - b.navOrder);
  return (
    <div className="min-h-screen bg-white font-sans text-neutral-900 antialiased dark:bg-neutral-950 dark:text-neutral-100">
      <header className="border-b border-neutral-200 dark:border-neutral-800">
        <div className="mx-auto max-w-3xl px-4 py-4">
          <div className="flex flex-wrap items-baseline gap-x-3">
            <a href="/" className="text-xl font-bold tracking-tight">
              {site.title}
            </a>
            {site.subtitle && (
              <span className="text-sm text-neutral-500 dark:text-neutral-400">
                {site.subtitle}
              </span>
            )}
          </div>
          <nav className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-sm" aria-label="站点导航">
            <a href="/" className="text-neutral-600 hover:underline dark:text-neutral-300">
              首页
            </a>
            <a
              href="/archive/"
              className="text-neutral-600 hover:underline dark:text-neutral-300"
            >
              归档
            </a>
            <a
              href="/albums/"
              className="text-neutral-600 hover:underline dark:text-neutral-300"
            >
              相册
            </a>
            {ordered.map((p) => (
              <a
                key={p.id}
                href={`/pages/${encodeURIComponent(p.slug)}/`}
                className="text-neutral-600 hover:underline dark:text-neutral-300"
              >
                {p.title}
              </a>
            ))}
            <a
              href="/feed.xml"
              className="text-neutral-600 hover:underline dark:text-neutral-300"
            >
              RSS
            </a>
          </nav>
        </div>
      </header>
      <main className="mx-auto max-w-3xl px-4 py-8">{children}</main>
      <footer className="border-t border-neutral-200 dark:border-neutral-800">
        <div className="mx-auto max-w-3xl px-4 py-6 text-sm text-neutral-500">
          {site.title} · 静态站点
        </div>
      </footer>
    </div>
  );
}
