import { useState } from 'react';
import type { FormEvent } from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router';
import { ApiError, adminApi } from '../api/client';
import { ErrorText } from '../components/ui';
import { useAuth } from '../lib/auth';

export function LoginPage() {
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const navigate = useNavigate();
  const location = useLocation();
  const { status, refresh } = useAuth();

  if (status === 'authed') {
    return <Navigate to="/articles" replace />;
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      await adminApi.login(password);
      refresh();
      const from = (location.state as { from?: string } | null)?.from ?? '/articles';
      navigate(from, { replace: true });
    } catch (err) {
      setError(
        err instanceof ApiError && err.status === 401
          ? '口令不正确，请重试。'
          : err instanceof Error
            ? err.message
            : '登录失败',
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto max-w-sm pt-16">
      <h1 className="mb-1 text-xl font-bold">monoblog 后台</h1>
      <p className="mb-4 text-sm text-neutral-500">单账号登录，请输入管理员口令。</p>
      <form onSubmit={onSubmit} className="space-y-3">
        <input
          type="password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          placeholder="管理员口令"
          autoComplete="current-password"
          autoFocus
          className="w-full rounded border border-neutral-300 px-3 py-2"
        />
        <ErrorText message={error} />
        <button
          type="submit"
          disabled={busy || password.length === 0}
          className="w-full rounded bg-neutral-900 px-3 py-2 text-white disabled:opacity-50"
        >
          {busy ? '登录中…' : '登录'}
        </button>
      </form>
    </div>
  );
}
