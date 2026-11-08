import { useState } from 'react';
import type { FormEvent } from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router';
import { IconLogin } from '@tabler/icons-react';
import { ApiError, adminApi } from '../api/client';
import { Btn, ErrorText, Field, Input } from '../components/ui';
import { useAuth } from '../lib/auth';

export function LoginPage() {
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const navigate = useNavigate();
  const location = useLocation();
  const { status, refresh } = useAuth();
  const requested = (location.state as { from?: unknown } | null)?.from;
  const from =
    typeof requested === 'string' &&
    requested.startsWith('/') &&
    !requested.startsWith('//') &&
    !requested.includes('\\') &&
    !requested.startsWith('/login')
      ? requested
      : '/articles';

  if (status === 'authed') {
    return <Navigate to={from} replace />;
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (busy || !password) return;
    setError('');
    setBusy(true);
    try {
      await adminApi.login(password);
      await refresh();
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
        <Field label="管理员口令">
          <Input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="管理员口令"
            autoComplete="current-password"
            autoFocus
            disabled={busy}
          />
        </Field>
        <ErrorText message={error} />
        <Btn
          type="submit"
          variant="primary"
          icon={<IconLogin size={16} />}
          disabled={busy || password.length === 0}
          className="w-full"
        >
          {busy ? '登录中…' : '登录'}
        </Btn>
      </form>
    </div>
  );
}
