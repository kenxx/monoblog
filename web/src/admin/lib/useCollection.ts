import { useCallback, useEffect, useRef, useState } from 'react';

export interface CollectionActions {
  load: () => Promise<boolean>;
  mutate: (operation: () => Promise<void>, onError?: (message: string) => void) => Promise<boolean>;
  isBusy: () => boolean;
  isActive: () => boolean;
  setError: (message: string) => void;
}

/** A collection accepts only its newest response and serializes its own mutations. */
export function useCollection<T>(fetchItems: () => Promise<T[]>) {
  const [items, setItems] = useState<T[]>([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const fetchRef = useRef(fetchItems);
  fetchRef.current = fetchItems;
  const requests = useRef(0);
  const active = useRef(false);
  const busyRef = useRef(false);
  const isActive = useCallback(() => active.current, []);
  const isBusy = useCallback(() => busyRef.current, []);

  const load = useCallback(async () => {
    const request = ++requests.current;
    if (!active.current) return false;
    setLoading(true);
    setError('');
    try {
      const result = await fetchRef.current();
      if (!active.current || request !== requests.current) return false;
      setItems(result);
      return true;
    } catch (error) {
      if (active.current && request === requests.current) {
        setError(error instanceof Error ? error.message : '加载失败');
      }
      return false;
    } finally {
      if (active.current && request === requests.current) setLoading(false);
    }
  }, []);

  const replaceItems = useCallback((result: T[]) => {
    ++requests.current;
    if (active.current) {
      setItems(result);
      setLoading(false);
    }
  }, []);

  const mutate = useCallback(async (operation: () => Promise<void>, onError?: (message: string) => void) => {
    if (!active.current || busyRef.current) return false;
    busyRef.current = true;
    setBusy(true);
    setError('');
    try {
      await operation();
      return true;
    } catch (error) {
      if (active.current) (onError ?? setError)(error instanceof Error ? error.message : '操作失败');
      return false;
    } finally {
      busyRef.current = false;
      if (active.current) setBusy(false);
    }
  }, []);

  useEffect(() => {
    active.current = true;
    void load();
    return () => {
      active.current = false;
      ++requests.current;
    };
  }, [load]);
  return { items, error, loading, busy, load, mutate, isBusy, isActive, setError, replaceItems };
}
