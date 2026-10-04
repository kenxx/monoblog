import { BrowserRouter, Link, Navigate, Route, Routes } from 'react-router';
import { ArticleEditPage } from './pages/ArticleEdit';
import { ArticleListPage } from './pages/ArticleList';
import { LoginPage } from './pages/Login';
import { SettingsPage } from './pages/Settings';

/**
 * 后台 SPA 骨架。第 1 步只搭路由与页面占位；
 * 完整编辑器（实时预览、自动保存）是第 2 步的事。
 */
export function App() {
  return (
    <BrowserRouter>
      <div className="min-h-screen bg-neutral-50 font-sans text-neutral-900 antialiased">
        <nav className="border-b border-neutral-200 bg-white">
          <div className="mx-auto flex max-w-5xl items-center gap-6 px-4 py-3">
            <span className="font-bold tracking-tight">monoblog 后台</span>
            <Link to="/articles" className="text-sm text-neutral-600 hover:text-neutral-900">
              文章
            </Link>
            <Link to="/settings" className="text-sm text-neutral-600 hover:text-neutral-900">
              设置
            </Link>
          </div>
        </nav>
        <main className="mx-auto max-w-5xl px-4 py-6">
          <Routes>
            <Route path="/" element={<Navigate to="/articles" replace />} />
            <Route path="/login" element={<LoginPage />} />
            <Route path="/articles" element={<ArticleListPage />} />
            <Route path="/articles/new" element={<ArticleEditPage />} />
            <Route path="/articles/:id" element={<ArticleEditPage />} />
            <Route path="/settings" element={<SettingsPage />} />
          </Routes>
        </main>
      </div>
    </BrowserRouter>
  );
}
