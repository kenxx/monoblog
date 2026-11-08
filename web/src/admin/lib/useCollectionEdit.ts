import { useEffect, useRef, useState } from 'react';
import type { CollectionActions } from './useCollection';

/** Renaming has an explicit session; a completed request cannot close a later edit. */
export function useCollectionEdit(
  collection: CollectionActions,
  update: (id: number, name: string) => Promise<unknown>,
) {
  const [editing, setEditing] = useState<number | null>(null);
  const [name, setName] = useState('');
  const session = useRef<{ id: number } | null>(null);
  const nameRef = useRef('');
  useEffect(
    () => () => {
      session.current = null;
    },
    [],
  );

  function begin(item: { id: number; name: string }) {
    if (collection.isBusy()) return;
    session.current = { id: item.id };
    nameRef.current = item.name;
    setEditing(item.id);
    setName(item.name);
    collection.setError('');
  }
  function change(value: string) {
    if (collection.isBusy()) return;
    nameRef.current = value;
    setName(value);
  }
  function cancel() {
    if (collection.isBusy()) return;
    session.current = null;
    setEditing(null);
  }
  async function save() {
    const current = session.current;
    const next = nameRef.current.trim();
    if (!current || !next || collection.isBusy()) return;
    const success = await collection.mutate(async () => {
      await update(current.id, next);
      await collection.load();
    });
    if (success && collection.isActive() && session.current === current) {
      session.current = null;
      setEditing(null);
    }
  }
  return { editing, name, begin, change, cancel, save };
}
