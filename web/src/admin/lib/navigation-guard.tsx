import { createContext, useCallback, useContext, useEffect, useRef, type ReactNode, type RefObject } from 'react';
import { useBlocker } from 'react-router';

type Release = () => void;
type LeaveGuard = () => Release | null;
interface NavigationGuards {
  register: (guard: LeaveGuard) => Release;
  requestLeave: () => Release | null;
}
const GuardContext = createContext<NavigationGuards | null>(null);
const LEAVE_MESSAGE = '有未保存的修改，确定要离开吗？';

/** 登出等外部副作用必须先询问页面，获准后才暂时放行路由跳转。 */
export function NavigationGuardProvider({ children }: { children: ReactNode }) {
  const guards = useRef(new Set<LeaveGuard>());
  const register = useCallback((guard: LeaveGuard) => {
    guards.current.add(guard);
    return () => {
      guards.current.delete(guard);
    };
  }, []);
  const requestLeave = useCallback(() => {
    const releases: Release[] = [];
    for (const guard of guards.current) {
      const release = guard();
      if (!release) {
        releases.forEach((reset) => reset());
        return null;
      }
      releases.push(release);
    }
    return () => {
      releases.forEach((reset) => reset());
    };
  }, []);
  return <GuardContext.Provider value={{ register, requestLeave }}>{children}</GuardContext.Provider>;
}

export function useNavigationGuard() {
  return useContext(GuardContext);
}

/** 同一份 dirty 状态保护站内跳转、浏览器离开，以及登出前的网络请求。 */
export function useUnsavedChanges(dirty: RefObject<boolean>) {
  const guards = useNavigationGuard();
  const allowed = useRef(false);
  useEffect(
    () =>
      guards?.register(() => {
        if (dirty.current && !window.confirm(LEAVE_MESSAGE)) return null;
        allowed.current = true;
        return () => {
          allowed.current = false;
        };
      }),
    [guards?.register, dirty],
  );
  useEffect(() => {
    const beforeUnload = (event: BeforeUnloadEvent) => {
      if (dirty.current) {
        event.preventDefault();
        event.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', beforeUnload);
    return () => window.removeEventListener('beforeunload', beforeUnload);
  }, [dirty]);
  const blocker = useBlocker(() => dirty.current && !allowed.current);
  useEffect(() => {
    if (blocker.state === 'blocked') {
      if (window.confirm(LEAVE_MESSAGE)) blocker.proceed();
      else blocker.reset();
    }
  }, [blocker]);
}
