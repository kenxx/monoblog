/** 后台会话靠 HttpOnly Cookie；网络故障与会话过期分别处理。 */
import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { Link, Navigate, useLocation, useNavigate } from 'react-router';
import { IconRefresh } from '@tabler/icons-react';
import { ApiError, adminApi, setUnauthorizedHandler } from '../api/client';
import { Btn } from '../components/ui';
import { useNavigationGuard } from './navigation-guard';

type AuthStatus = 'checking' | 'authed' | 'guest' | 'error';

const AuthCtx = createContext<{ status: AuthStatus; refresh: () => Promise<void> }>({
  status: 'checking',
  refresh: async () => {},
});

export function useAuth() {
  return useContext(AuthCtx);
}

/** 挂在 RouterProvider 内部；只接受最后一次会话探测的结果。 */
export function AuthBridge({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<AuthStatus>('checking');
  const generation = useRef(0);
  const mounted = useRef(true);

  const refresh = useCallback(async () => {
    const request = ++generation.current;
    setStatus('checking');
    try {
      await adminApi.listPosts({ limit: 1, offset: 0 });
      if (mounted.current && request === generation.current) setStatus('authed');
    } catch (err) {
      if (mounted.current && request === generation.current) {
        setStatus(err instanceof ApiError && err.status === 401 ? 'guest' : 'error');
      }
    }
  }, []);

  useEffect(() => {
    mounted.current = true;
    setUnauthorizedHandler(() => {
      ++generation.current;
      setStatus('guest');
    });
    void refresh();
    return () => {
      mounted.current = false;
      ++generation.current;
      setUnauthorizedHandler(null);
    };
  }, [refresh]);

  return <AuthCtx.Provider value={{ status, refresh }}>{children}</AuthCtx.Provider>;
}

export function RequireAuth({ children }: { children: ReactNode }) {
  const { status, refresh } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const admitted = useRef(false);
  if (status === 'authed') admitted.current = true;
  const from = location.pathname + location.search + location.hash;
  useEffect(() => {
    if (status === 'guest' && admitted.current) {
      // 保留已挂载的编辑器，让其 useBlocker 有机会保护未保存的内容。
      void navigate('/login', { replace: true, state: { from } });
    }
  }, [status, navigate, from]);
  if (status === 'checking' && !admitted.current) {
    return <p className="py-10 text-center text-sm text-neutral-500">正在验证登录态…</p>;
  }
  if (status === 'error' && !admitted.current) {
    return (
      <div className="py-10 text-center text-sm">
        <p className="text-red-600">无法验证登录态，请检查网络后重试。</p>
        <Btn variant="ghost" icon={<IconRefresh size={16} />} className="mt-2" onClick={() => void refresh()}>
          重试
        </Btn>
      </div>
    );
  }
  if (status === 'guest' && !admitted.current) {
    return <Navigate to="/login" replace state={{ from }} />;
  }
  return (
    <>
      {status === 'checking' && (
        <p role="status" className="mb-3 text-sm text-neutral-500">
          正在验证登录态…
        </p>
      )}
      {status === 'error' && (
        <div role="alert" className="mb-3 text-sm text-red-600">
          无法验证登录态，请检查网络后重试。
          <Btn size="sm" variant="ghost" icon={<IconRefresh size={16} />} onClick={() => void refresh()}>
            重试
          </Btn>
        </div>
      )}
      {status === 'guest' && (
        <p role="alert" className="mb-3 text-sm text-red-600">
          登录已过期，请先保留未保存的内容，再
          <Link to="/login" state={{ from }} className="underline">
            重新登录
          </Link>
          。
        </p>
      )}
      {children}
    </>
  );
}

/** 先保护草稿，再清除会话；失败时恢复离开保护且保留页面。 */
export function useLogout() {
  const { refresh } = useAuth();
  const guards = useNavigationGuard();
  const navigate = useNavigate();
  const busyRef = useRef(false);
  const [busy, setBusy] = useState(false);
  async function logout() {
    if (busyRef.current) return;
    const release = guards ? guards.requestLeave() : () => {};
    if (!release) return;
    busyRef.current = true;
    setBusy(true);
    try {
      await adminApi.logout();
      await refresh();
      await navigate('/login', { replace: true });
    } catch (error) {
      window.alert(error instanceof Error ? error.message : '登出失败，请重试。');
    } finally {
      release();
      busyRef.current = false;
      setBusy(false);
    }
  }
  return { logout, busy };
}
