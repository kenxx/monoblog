/** Coalesce rapid edits yet checkpoint continuous typing. Only serialize when flushing. */
export function createRecoveryQueue(wait = 350, maxWait = 2000) {
  let pending: (() => void) | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let maxTimer: ReturnType<typeof setTimeout> | undefined;

  function clear() {
    clearTimeout(timer);
    clearTimeout(maxTimer);
    timer = undefined;
    maxTimer = undefined;
    pending = null;
  }

  function flush() {
    const write = pending;
    clear();
    write?.();
  }

  return {
    schedule(write: () => void) {
      pending = write;
      clearTimeout(timer);
      timer = setTimeout(flush, wait);
      maxTimer ??= setTimeout(flush, maxWait);
    },
    flush,
    clear,
  };
}
