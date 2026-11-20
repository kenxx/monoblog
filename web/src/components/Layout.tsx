import type { ReactNode } from 'react';
import type { ContentPage, SiteInfo } from '../lib/content';

/**
 * 公开站页面骨架（MPA 多页静态）。
 *
 * 导航：首页 / 归档 / 分类 / 标签 / 相册 + 自定义导航页（按 navOrder）+ RSS。
 * 标题用 site.title、副标题用 site.subtitle（内容快照 v2 site 节）。
 *
 * 默认无客户端 JS；含表格 / 代码块 / 评论区的页面由 site.tsx 在
 * <head> 内单独注入渐进增强脚本（见 scripts/site.tsx）。
 */
export function Layout({
  site,
  navPages,
  currentPath,
  children,
  gallery = false,
}: {
  site: SiteInfo;
  navPages: ContentPage[];
  currentPath?: string;
  children: ReactNode;
  gallery?: boolean;
}) {
  const ordered = [...navPages].sort((a, b) => a.navOrder - b.navOrder);
  const links = [
    { href: '/', label: '首页' },
    { href: '/archive/', label: '归档' },
    { href: '/categories/', label: '分类' },
    { href: '/tags/', label: '标签' },
    { href: '/albums/', label: '相册' },
    ...ordered.map((p) => ({ href: `/pages/${encodeURIComponent(p.slug)}/`, label: p.title })),
    { href: '/feed.xml', label: 'RSS' },
  ];
  return (
    <div
      className={`reader-site min-h-screen bg-white font-sans text-neutral-900 antialiased dark:bg-neutral-950 dark:text-neutral-100 ${gallery ? 'gallery-layout' : ''}`}
    >
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-10 focus:rounded focus:bg-neutral-900 focus:px-3 focus:py-2 focus:text-white"
      >
        跳到主要内容
      </a>
      <header className="border-b border-neutral-200 dark:border-neutral-800">
        <div className={gallery ? 'gallery-container py-4' : 'mx-auto max-w-3xl px-4 py-4'}>
          <div className="flex flex-wrap items-baseline gap-x-3">
            <a href="/" className="text-xl font-bold tracking-tight">
              {site.title}
            </a>
            {site.subtitle && <span className="text-sm text-neutral-500 dark:text-neutral-400">{site.subtitle}</span>}
          </div>
          <nav className="reader-nav mt-2 flex flex-wrap gap-x-4 gap-y-1 text-sm" aria-label="站点导航">
            {links.map(({ href, label }) => (
              <a
                key={href}
                href={href}
                aria-current={currentPath === href ? 'page' : undefined}
                className="reader-nav-link text-neutral-600 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 aria-[current=page]:font-semibold aria-[current=page]:underline dark:text-neutral-300"
              >
                {label}
              </a>
            ))}
          </nav>
        </div>
      </header>
      <main
        id="main-content"
        tabIndex={-1}
        className={gallery ? 'gallery-container gallery-main' : 'mx-auto max-w-3xl px-4 py-8'}
      >
        {children}
      </main>
      <footer className="border-t border-neutral-200 dark:border-neutral-800">
        <div className={`${gallery ? 'gallery-container' : 'mx-auto max-w-3xl px-4'} py-6 text-sm text-neutral-500`}>
          {site.title} · 静态站点
        </div>
      </footer>
    </div>
  );
}
