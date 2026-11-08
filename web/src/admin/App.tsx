import { Link, Navigate, Outlet, RouterProvider, createBrowserRouter } from 'react-router';
import { lazy, Suspense, type ReactNode } from 'react';
import {
  IconArticle,
  IconExternalLink,
  IconLogout,
  IconMessageCircle,
  IconPhoto,
  IconSettings,
  IconTags,
} from '@tabler/icons-react';
import { AuthBridge, RequireAuth, useAuth, useLogout } from './lib/auth';
import { NavigationGuardProvider } from './lib/navigation-guard';
import { Btn, buttonClassName } from './components/ui';
import { DisplayControls } from './components/DisplayControls';
import { useDisplayPreferences } from './lib/display-preferences';
import './admin-theme.css';

const LoginPage = lazy(() => import('./pages/Login').then((page) => ({ default: page.LoginPage })));
const ArticleListPage = lazy(() => import('./pages/ArticleList').then((page) => ({ default: page.ArticleListPage })));
const ArticleEditPage = lazy(() => import('./pages/ArticleEdit').then((page) => ({ default: page.ArticleEditPage })));
const ContentPage = lazy(() => import('./pages/Content').then((page) => ({ default: page.ContentPage })));
const AlbumsPage = lazy(() => import('./pages/Albums').then((page) => ({ default: page.AlbumsPage })));
const ArticleGalleryPage = lazy(() =>
  import('./pages/ArticleGallery').then((page) => ({ default: page.ArticleGalleryPage })),
);
const AlbumDetailPage = lazy(() => import('./pages/AlbumDetail').then((page) => ({ default: page.AlbumDetailPage })));
const CommentsPage = lazy(() => import('./pages/Comments').then((page) => ({ default: page.CommentsPage })));
const SettingsPage = lazy(() => import('./pages/Settings').then((page) => ({ default: page.SettingsPage })));

const NAV: { to: string; label: string; icon: ReactNode }[] = [
  { to: '/articles', label: '文章', icon: <IconArticle size={18} /> },
  { to: '/content', label: '内容管理', icon: <IconTags size={18} /> },
  { to: '/albums', label: '相册', icon: <IconPhoto size={18} /> },
  { to: '/comments', label: '评论', icon: <IconMessageCircle size={18} /> },
  { to: '/settings', label: '设置', icon: <IconSettings size={18} /> },
];

function guard(page: ReactNode) {
  return (
    <RequireAuth>
      <Suspense fallback={<p className="text-sm text-neutral-500">正在加载…</p>}>{page}</Suspense>
    </RequireAuth>
  );
}

function Layout() {
  const { status } = useAuth();
  const { logout, busy: loggingOut } = useLogout();
  const display = useDisplayPreferences();

  return (
    <div className="min-h-screen bg-neutral-50 font-sans text-neutral-900 antialiased">
      <nav className="bg-white">
        <div className="admin-container flex flex-wrap items-center gap-x-5 gap-y-3 px-4 py-3">
          <Link to="/articles" className="shrink-0 font-bold tracking-tight">
            monoblog 后台
          </Link>
          {status === 'authed' && (
            <>
              {NAV.map((n) => (
                <Link
                  key={n.to}
                  to={n.to}
                  className="inline-flex items-center gap-1.5 text-sm text-neutral-600 hover:text-neutral-900"
                >
                  <span aria-hidden="true">{n.icon}</span>
                  {n.label}
                </Link>
              ))}
            </>
          )}
          <div className="ml-auto flex flex-wrap items-center gap-1">
            <DisplayControls {...display} />
            {status === 'authed' && (
              <>
                <a href="/" className={buttonClassName('ghost', 'sm')}>
                  <IconExternalLink size={16} aria-hidden="true" />
                  查看前台
                </a>
                <Btn
                  variant="ghost"
                  size="sm"
                  icon={<IconLogout size={16} />}
                  disabled={loggingOut}
                  onClick={() => void logout()}
                >
                  登出
                </Btn>
              </>
            )}
          </div>
        </div>
      </nav>
      <main className="admin-container px-4 py-6">
        <Outlet />
      </main>
    </div>
  );
}

const router = createBrowserRouter(
  [
    {
      element: (
        <NavigationGuardProvider>
          <AuthBridge>
            <Layout />
          </AuthBridge>
        </NavigationGuardProvider>
      ),
      children: [
        {
          path: '/login',
          element: (
            <Suspense fallback={<p className="text-sm text-neutral-500">正在加载…</p>}>
              <LoginPage />
            </Suspense>
          ),
        },
        { path: '/', element: guard(<Navigate to="/articles" replace />) },
        { path: '/articles', element: guard(<ArticleListPage />) },
        { path: '/articles/new', element: guard(<ArticleEditPage />) },
        { path: '/articles/:id', element: guard(<ArticleEditPage />) },
        { path: '/content', element: guard(<ContentPage />) },
        { path: '/albums', element: guard(<AlbumsPage />) },
        { path: '/albums/article-images', element: guard(<ArticleGalleryPage />) },
        { path: '/albums/:id', element: guard(<AlbumDetailPage />) },
        { path: '/comments', element: guard(<CommentsPage />) },
        { path: '/settings', element: guard(<SettingsPage />) },
        { path: '*', element: guard(<Navigate to="/articles" replace />) },
      ],
    },
  ],
  // 后台由 Rust 服务托管在 /admin 下，basename 让刷新/深链正常工作
  { basename: '/admin' },
);

/**
 * 后台 SPA 入口。使用 data router，以便编辑页的 useBlocker
 *（未保存离开拦截）在站内跳转时生效。
 */
export function App() {
  return <RouterProvider router={router} />;
}
