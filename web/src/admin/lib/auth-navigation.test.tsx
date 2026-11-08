// @vitest-environment jsdom
import { act, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { createMemoryRouter, Outlet, RouterProvider } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../api/client';
import { AuthBridge, RequireAuth, useAuth, useLogout } from './auth';
import { NavigationGuardProvider, useUnsavedChanges } from './navigation-guard';

const mocks = vi.hoisted(() => ({ listPosts: vi.fn(), logout: vi.fn() }));
vi.mock('../api/client', async (original) => {
  const actual = await original<typeof import('../api/client')>();
  return { ...actual, adminApi: { ...actual.adminApi, ...mocks } };
});
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById('root')!);
  mocks.listPosts.mockReset().mockResolvedValue({ posts: [], total: 0 });
  mocks.logout.mockReset().mockResolvedValue({ ok: true });
});
afterEach(async () => {
  await act(() => root.unmount());
  vi.restoreAllMocks();
});

function Shell() {
  const { refresh } = useAuth();
  const { logout, busy } = useLogout();
  return (
    <>
      <button onClick={() => void refresh()}>验证</button>
      <button disabled={busy} onClick={() => void logout()}>
        登出
      </button>
      <Outlet />
    </>
  );
}
function Draft() {
  const [value, setValue] = useState('原始正文');
  const dirty = useRef(false);
  useUnsavedChanges(dirty);
  return (
    <input
      aria-label="正文"
      value={value}
      onChange={(event) => {
        dirty.current = true;
        setValue(event.target.value);
      }}
    />
  );
}
async function render() {
  const router = createMemoryRouter(
    [
      {
        element: (
          <NavigationGuardProvider>
            <AuthBridge>
              <Shell />
            </AuthBridge>
          </NavigationGuardProvider>
        ),
        children: [
          {
            path: '/articles/9',
            element: (
              <RequireAuth>
                <Draft />
              </RequireAuth>
            ),
          },
          { path: '/login', element: <p>登录页面</p> },
        ],
      },
    ],
    { initialEntries: ['/articles/9'] },
  );
  await act(() => root.render(<RouterProvider router={router} />));
  await act(() => {
    const input = document.querySelector<HTMLInputElement>('[aria-label="正文"]')!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, '未保存正文');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  return router;
}
async function click(label: string) {
  await act(() =>
    Array.from(document.querySelectorAll('button'))
      .find((button) => button.textContent === label)!
      .click(),
  );
}
function draft() {
  return document.querySelector<HTMLInputElement>('[aria-label="正文"]');
}

describe('认证变化中的草稿保护', () => {
  it('验证中、网络失败及重试成功均保留同一个编辑器与未保存输入', async () => {
    const router = await render();
    const input = draft();
    let fail!: (error: Error) => void;
    mocks.listPosts.mockImplementationOnce(
      () =>
        new Promise((_resolve, reject) => {
          fail = reject;
        }),
    );
    await click('验证');
    expect(document.body.textContent).toContain('正在验证登录态');
    expect(draft()).toBe(input);
    await act(() => fail(new ApiError(0, 'offline')));
    expect(document.body.textContent).toContain('无法验证登录态');
    expect(draft()).toBe(input);
    await click('重试');
    expect(draft()).toBe(input);
    expect(draft()?.value).toBe('未保存正文');
    expect(router.state.location.pathname).toBe('/articles/9');
  });

  it('取消登出不会清除会话，也不会卸载未保存的正文', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(false);
    const router = await render();
    await click('登出');
    expect(mocks.logout).not.toHaveBeenCalled();
    expect(mocks.listPosts).toHaveBeenCalledTimes(1);
    expect(router.state.location.pathname).toBe('/articles/9');
    expect(draft()?.value).toBe('未保存正文');
  });

  it('获准登出仅询问一次，等待请求时保留编辑器，并禁止重复登出', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
    let finish!: (value: { ok: boolean }) => void;
    mocks.logout.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const router = await render();
    mocks.listPosts.mockRejectedValueOnce(new ApiError(401, 'guest'));
    await click('登出');
    expect(draft()?.value).toBe('未保存正文');
    await click('登出');
    expect(mocks.logout).toHaveBeenCalledTimes(1);
    await act(() => finish({ ok: true }));
    expect(router.state.location.pathname).toBe('/login');
    expect(confirm).toHaveBeenCalledTimes(1);
  });

  it('登出失败后保留正文并恢复站内跳转和浏览器离开保护', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
    vi.spyOn(window, 'alert').mockImplementation(() => {});
    mocks.logout.mockRejectedValueOnce(new Error('offline'));
    const router = await render();
    await click('登出');
    expect(draft()?.value).toBe('未保存正文');
    confirm.mockReturnValue(false);
    await act(() => router.navigate('/login'));
    expect(router.state.location.pathname).toBe('/articles/9');
    expect(confirm).toHaveBeenCalledTimes(2);
    const event = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
  });
});
