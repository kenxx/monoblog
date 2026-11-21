import { IconFocus2 } from '@tabler/icons-react';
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
  sectionPath,
  children,
  wide = false,
}: {
  site: SiteInfo;
  navPages: ContentPage[];
  currentPath?: string;
  children: ReactNode;
  sectionPath?: string;
  wide?: boolean;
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
    <div className="reader-site">
      <a
        href="#main-content"
        className="reader-skip sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-10 focus:rounded focus:px-3 focus:py-2"
      >
        跳到主要内容
      </a>
      <header className="reader-header">
        <div className="reader-frame reader-header-inner">
          <a className="reader-brand" href="/" aria-label={site.title}>
            <span className="reader-brand-mark">
              <IconFocus2 size={19} aria-hidden="true" />
            </span>
            <span>
              <strong className="reader-brand-name">{site.title}</strong>
              {site.subtitle && <span className="reader-brand-subtitle">{site.subtitle}</span>}
            </span>
          </a>
          <nav className="reader-nav" aria-label="站点导航">
            {links.map(({ href, label }) => (
              <a
                key={href}
                href={href}
                aria-current={currentPath === href ? 'page' : sectionPath === href ? 'location' : undefined}
                className="reader-nav-link"
              >
                {label}
              </a>
            ))}
          </nav>
        </div>
      </header>
      <main id="main-content" tabIndex={-1} className={wide ? 'reader-main reader-main--wide' : 'reader-main'}>
        {children}
      </main>
      <footer className="reader-footer">
        <div className="reader-frame reader-footer-inner">
          <span>{site.title} · 静态站点</span>
          <a href="/feed.xml" aria-label="RSS 订阅">
            RSS
          </a>
        </div>
      </footer>
    </div>
  );
}
