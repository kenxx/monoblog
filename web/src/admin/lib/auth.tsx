/**
 * 后台会话状态。登录态靠 HttpOnly Cookie，任何接口 401 时 client.ts 会调用
 * setUnauthorizedHandler 注册的回调跳到 /login；这里再补一个挂载时探测，
 * 让未登录直接访问内页时不闪现内容。
 *
 * 注意：本文件运行在 data router（createBrowserRouter）上下文中，
 * 以便编辑页的 useBlocker（离开未保存拦截）正常工作。
 */
import { createContext, useContext, useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router';
import { adminApi, setUnauthorizedHandler } from '../api/client';

type AuthStatus = 'checking' | 'authed' | 'guest';

const AuthCtx = createContext<{ status: AuthStatus; refresh: () => void }>({
  status: 'checking',
  refresh: () => {},
});

export function useAuth() {
  return useContext(AuthCtx);
}

function probe(): Promise<boolean> {
  return adminApi
    .listPosts({ limit: 1, offset: 0 })
    .then(() => true)
    .catch(() => false);
}

/** 挂在 RouterProvider 内部：注册 401 跳转 + 登录态探测。 */
export function AuthBridge({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<AuthStatus>('checking');
  const navigate = useNavigate();

  useEffect(() => {
    setUnauthorizedHandler(() => navigate('/login', { replace: true }));
    let alive = true;
    probe().then((ok) => {
      if (alive) setStatus(ok ? 'authed' : 'guest');
    });
    return () => {
      alive = false;
      setUnauthorizedHandler(null);
    };
  }, [navigate ]);

  return (
    <AuthCtx.Provider
      value={{ status, refresh: () => void probe().then((ok) => setStatus(ok ? 'authed' : 'guest')) }}
    >
      {children}
    </AuthCtx.Provider>
  );
}

export function RequireAuth({ children }: { children: ReactNode }) {
  const { status } = useAuth();
  const location = useLocation();
  if (status === 'checking') {
    return <p className="py-10 text-center text-sm text-neutral-500">正在验证登录态…</p>;
  }
  if (status === 'guest') {
    return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  }
  return <>{children}</>;
}
