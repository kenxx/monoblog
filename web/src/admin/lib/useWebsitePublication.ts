import { useEffect, useRef, useState } from 'react';
import { adminApi } from '../api/client';

export type PublicationAction = 'published' | 'withdrawn' | 'deleted';
interface Messages<Action extends string> {
  progress: (action: Action) => string;
  success: (action: Action) => string;
  failure: (action: Action) => string;
}

/** 保存内容由调用方负责；发布失败只重试网站，不重复内容写入。 */
export function useWebsitePublication<Action extends string>(
  messages: Messages<Action>,
  initialNotice = '',
  onPendingChange?: (pending: boolean) => void,
) {
  const [pending, setPending] = useState<Action | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState(initialNotice);
  const pendingRef = useRef<Action | null>(null);
  const busyRef = useRef(false);
  const alive = useRef(true);
  const generation = useRef(0);
  const current = useRef({ messages, onPendingChange });
  current.current = { messages, onPendingChange };
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      ++generation.current;
    };
  }, []);

  async function publish(action: Action): Promise<string | null> {
    if (!alive.current || busyRef.current) return null;
    busyRef.current = true;
    const request = ++generation.current;
    pendingRef.current = action;
    setBusy(true);
    setPending(action);
    setError('');
    setNotice(current.current.messages.progress(action));
    current.current.onPendingChange?.(true);
    const active = () => alive.current && request === generation.current;
    try {
      const result = await adminApi.triggerBuild();
      if (!active()) return null;
      if (!result.ok) throw new Error('Website publication failed');
      const message = current.current.messages.success(action);
      pendingRef.current = null;
      setPending(null);
      setNotice(message);
      current.current.onPendingChange?.(false);
      return message;
    } catch {
      if (active()) {
        setNotice('');
        setError(current.current.messages.failure(action));
      }
      return null;
    } finally {
      busyRef.current = false;
      if (active()) setBusy(false);
    }
  }
  return {
    publish,
    retry: () => (pendingRef.current === null ? Promise.resolve(null) : publish(pendingRef.current)),
    pending,
    busy,
    error,
    notice,
    setNotice,
    clearFeedback: () => {
      setError('');
      setNotice('');
    },
  };
}

export const articlePublicationMessages: Messages<PublicationAction> = {
  progress: (action) => (action === 'published' ? '内容已保存，正在发布到网站…' : '正在更新网站…'),
  success: (action) =>
    action === 'published' ? '已发布到网站' : action === 'withdrawn' ? '已从网站撤回' : '已从网站删除',
  failure: (action) =>
    `内容已${action === 'published' ? '保存' : action === 'withdrawn' ? '撤回' : '删除'}，网站更新失败，请重试。`,
};
