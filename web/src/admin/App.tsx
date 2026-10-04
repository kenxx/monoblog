import {
  Link,
  Navigate,
  Outlet,
  RouterProvider,
  createBrowserRouter,
  useNavigate,
} from 'react-router';
import type { ReactNode } from 'react';
import { AlbumDetailPage } from './pages/AlbumDetail';
import { AlbumsPage } from './pages/Albums';
import { ArticleEditPage } from './pages/ArticleEdit';
import { ArticleListPage } from './pages/ArticleList';
import { CommentsPage } from './pages/Comments';
import { ContentPage } from './pages/Content';
import { LoginPage } from './pages/Login';
import { SettingsPage } from './pages/Settings';
import { AuthBridge, RequireAuth, useAuth } from './lib/auth';
import { adminApi } from './api/client';

const NAV: { to: string; label: string }[] = [
  { to: '/articles', label: '文章' },
  { to: '/content', label: '内容管理' },
  { to: '/albums', label: '相册' },
  { to: '/comments', label: '评论' },
  { to: '/settings', label: '设置' },
];

function guard(page: ReactNode) {
  return <RequireAuth>{page}</RequireAuth>;
}

function Layout() {
  const navigate = useNavigate();
  const { status, refresh } = useAuth();

  async function logout() {
    try {
      await adminApi.logout();
    } catch {
      /* 忽略登出时的网络错误，本地直接跳登录页 */
    }
    refresh();
    navigate('/login', { replace: true });
  }

  return (
    <div className="min-h-screen bg-neutral-50 font-sans text-neutral-900 antialiased">
      <nav className="border-b border-neutral-200 bg-white">
        <div className="mx-auto flex max-w-5xl items-center gap-5 px-4 py-3">
          <Link to="/articles" className="font-bold tracking-tight">
            monoblog 后台
          </Link>
          {status === 'authed' && (
            <>
              {NAV.map((n) => (
                <Link
                  key={n.to}
                  to={n.to}
                  className="text-sm text-neutral-600 hover:text-neutral-900"
                >
                  {n.label}
                </Link>
              ))}
              <span className="flex-1" />
              <a href="/" className="text-sm text-neutral-600 hover:text-neutral-900">
                查看前台 ↗
              </a>
              <button
                onClick={() => void logout()}
                className="text-sm text-neutral-600 hover:text-neutral-900"
              >
                登出
              </button>
            </>
          )}
        </div>
      </nav>
      <main className="mx-auto max-w-5xl px-4 py-6">
        <Outlet />
      </main>
    </div>
  );
}

const router = createBrowserRouter(
  [
  {
    element: (
      <AuthBridge>
        <Layout />
      </AuthBridge>
    ),
    children: [
      { path: '/login', element: <LoginPage /> },
      { path: '/', element: guard(<Navigate to="/articles" replace />) },
      { path: '/articles', element: guard(<ArticleListPage />) },
      { path: '/articles/new', element: guard(<ArticleEditPage />) },
      { path: '/articles/:id', element: guard(<ArticleEditPage />) },
      { path: '/content', element: guard(<ContentPage />) },
      { path: '/albums', element: guard(<AlbumsPage />) },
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
