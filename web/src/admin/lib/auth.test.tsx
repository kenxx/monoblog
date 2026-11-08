// @vitest-environment jsdom
import { act, useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { createMemoryRouter, Outlet, RouterProvider, useBlocker } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../api/client';
import { LoginPage } from '../pages/Login';
import { AuthBridge, RequireAuth } from './auth';

const mocks = vi.hoisted(() => ({
  listPosts: vi.fn(),
  login: vi.fn(),
  unauthorized: null as (() => void) | null,
}));
vi.mock('../api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../api/client')>();
  return {
    ...actual,
    adminApi: { ...actual.adminApi, listPosts: mocks.listPosts, login: mocks.login },
    setUnauthorizedHandler: (handler: (() => void) | null) => {
      mocks.unauthorized = handler;
    },
  };
});

let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById('root')!);
  mocks.listPosts.mockReset();
  mocks.login.mockReset();
});
afterEach(async () => {
  await act(() => root.unmount());
});

async function render(initial = '/articles/9?q=foo#bar') {
  const router = createMemoryRouter(
    [
      {
        path: '/login',
        element: (
          <AuthBridge>
            <LoginPage />
          </AuthBridge>
        ),
      },
      {
        path: '/articles/:id',
        element: (
          <AuthBridge>
            <RequireAuth>
              <p>文章详情</p>
            </RequireAuth>
          </AuthBridge>
        ),
      },
      {
        path: '/articles',
        element: (
          <AuthBridge>
            <RequireAuth>
              <p>文章列表</p>
            </RequireAuth>
          </AuthBridge>
        ),
      },
    ],
    { initialEntries: [initial] },
  );
  await act(() => root.render(<RouterProvider router={router} />));
  return router;
}

describe('后台会话', () => {
  it('网络错误允许重试，不把连接故障当作会话过期', async () => {
    mocks.listPosts.mockRejectedValueOnce(new ApiError(0, 'offline')).mockResolvedValue({ posts: [], total: 0 });
    const router = await render();
    expect(router.state.location.pathname).toBe('/articles/9');
    expect(document.body.textContent).toContain('无法验证登录态');
    await act(() => document.querySelector<HTMLButtonElement>('button')!.click());
    expect(document.body.textContent).toContain('文章详情');
  });

  it('401 清除登录状态并保留原路由、查询与片段', async () => {
    mocks.listPosts.mockResolvedValue({ posts: [], total: 0 });
    const router = await render();
    expect(document.body.textContent).toContain('文章详情');
    mocks.listPosts.mockRejectedValue(new ApiError(401, 'expired'));
    await act(() => mocks.unauthorized!());
    expect(router.state.location.pathname).toBe('/login');
    expect(router.state.location.state).toEqual({ from: '/articles/9?q=foo#bar' });
  });

  it('登录等待会话验证成功后返回原页面', async () => {
    mocks.listPosts.mockRejectedValueOnce(new ApiError(401, 'guest')).mockResolvedValue({ posts: [], total: 0 });
    mocks.login.mockResolvedValue({ ok: true });
    // 共用 AuthBridge 与实际应用一致，避免路由切换时重新探测。
    const router = createMemoryRouter(
      [
        {
          element: (
            <AuthBridge>
              <Routes />
            </AuthBridge>
          ),
          children: [
            { path: '/login', element: <LoginPage /> },
            {
              path: '/articles/:id',
              element: (
                <RequireAuth>
                  <p>文章详情</p>
                </RequireAuth>
              ),
            },
          ],
        },
      ],
      { initialEntries: ['/articles/9?q=foo#bar'] },
    );
    await act(() => root.render(<RouterProvider router={router} />));
    const input = document.querySelector<HTMLInputElement>('input')!;
    await act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'password');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(() =>
      document.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })),
    );
    expect(mocks.login).toHaveBeenCalledWith('password');
    expect(router.state.location.pathname + router.state.location.search + router.state.location.hash).toBe(
      '/articles/9?q=foo#bar',
    );
    expect(document.body.textContent).toContain('文章详情');
  });

  it('会话过期时允许编辑器阻止离开并保留未保存的内容', async () => {
    mocks.listPosts.mockResolvedValue({ posts: [], total: 0 });
    const router = createMemoryRouter(
      [
        {
          element: (
            <AuthBridge>
              <Routes />
            </AuthBridge>
          ),
          children: [
            { path: '/login', element: <LoginPage /> },
            {
              path: '/articles/:id',
              element: (
                <RequireAuth>
                  <BlockedEditor />
                </RequireAuth>
              ),
            },
          ],
        },
      ],
      { initialEntries: ['/articles/9'] },
    );
    await act(() => root.render(<RouterProvider router={router} />));
    await act(() => mocks.unauthorized!());
    expect(router.state.location.pathname).toBe('/articles/9');
    expect(document.body.textContent).toContain('登录已过期');
    expect(document.body.textContent).toContain('未保存正文');
  });
});

function Routes() {
  return <Outlet />;
}
function BlockedEditor() {
  const blocker = useBlocker(true);
  useEffect(() => {
    if (blocker.state === 'blocked') blocker.reset();
  }, [blocker]);
  return <p>未保存正文</p>;
}
