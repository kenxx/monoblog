import { useEffect, useRef, useState } from 'react';
import type { ArticleForm } from './article-form';
import {
  discardRecovery,
  isRecoveryStorageEvent,
  readArticleRecovery,
  removeOwnRecovery,
  writeArticleRecovery,
  type ArticleRecovery,
} from './article-recovery';

interface Options {
  article: number | 'new';
  ready: boolean;
  dirty: boolean;
  form: ArticleForm;
  base: string | null;
  slugTouched: boolean;
  apply: (copy: ArticleRecovery) => void;
}

export function useArticleRecovery({ article, ready, dirty, form, base, slugTouched, apply }: Options) {
  const [ownId] = useState(() => crypto.randomUUID?.() ?? Math.random().toString(36).slice(2));
  const [copies, setCopies] = useState<ArticleRecovery[]>([]);
  const [error, setError] = useState('');
  const restored = useRef<ArticleRecovery | null>(null);
  const refresh = () => setCopies(readArticleRecovery(window.localStorage, article, ownId));

  useEffect(() => {
    if (!ready) return;
    const read = () => {
      try {
        setCopies(readArticleRecovery(window.localStorage, article, ownId));
      } catch {
        setError('无法读取此浏览器的草稿恢复副本。');
      }
    };
    const onStorage = (event: StorageEvent) => {
      if (isRecoveryStorageEvent(event)) read();
    };
    read();
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [article, ownId, ready]);

  useEffect(() => {
    if (!ready || !dirty) return;
    try {
      writeArticleRecovery(window.localStorage, article, ownId, {
        form,
        base: restored.current ? restored.current.base : base,
        slugTouched,
      });
      setError('');
    } catch {
      setError('无法在此浏览器保存恢复副本；请手动保存或复制正文后再离开。');
    }
  }, [article, base, dirty, form, ownId, ready, slugTouched]);

  function restore(copy: ArticleRecovery) {
    if (dirty) return false;
    try {
      if (window.localStorage.getItem(copy.key) !== copy.raw) {
        refresh();
        setError('恢复副本已在其他标签页更新，请重新选择。');
        return false;
      }
      restored.current = copy;
      apply(copy);
      return true;
    } catch {
      setError('无法读取此浏览器的草稿恢复副本。');
      return false;
    }
  }

  function discard(copy: ArticleRecovery) {
    try {
      const removed = discardRecovery(window.localStorage, copy);
      refresh();
      if (!removed) setError('恢复副本已在其他标签页更新，请重新选择。');
    } catch {
      setError('无法丢弃此浏览器的草稿恢复副本。');
    }
  }

  function committed(keepRestored = false) {
    try {
      removeOwnRecovery(window.localStorage, article, ownId);
      if (restored.current && !keepRestored) discardRecovery(window.localStorage, restored.current);
      restored.current = null;
      refresh();
    } catch {
      setError('内容已保存，但无法清理本地恢复副本。');
    }
  }

  return { copies, error, restore, discard, committed };
}
