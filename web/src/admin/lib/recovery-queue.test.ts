import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRecoveryQueue } from './recovery-queue';

describe('draft recovery write queue', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('coalesces rapid input and writes only the latest value', () => {
    const queue = createRecoveryQueue();
    const old = vi.fn();
    const latest = vi.fn();
    queue.schedule(old);
    vi.advanceTimersByTime(200);
    queue.schedule(latest);
    vi.advanceTimersByTime(349);
    expect(old).not.toHaveBeenCalled();
    expect(latest).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(latest).toHaveBeenCalledOnce();
    expect(old).not.toHaveBeenCalled();
  });

  it('checkpoints continuous typing and flushes once on exit', () => {
    const queue = createRecoveryQueue();
    const write = vi.fn();
    for (let i = 0; i < 10; i += 1) {
      queue.schedule(write);
      vi.advanceTimersByTime(200);
    }
    expect(write).toHaveBeenCalledOnce();
    queue.schedule(write);
    queue.flush();
    vi.runAllTimers();
    expect(write).toHaveBeenCalledTimes(2);
  });

  it('does not resurrect a committed draft', () => {
    const queue = createRecoveryQueue();
    const write = vi.fn();
    queue.schedule(write);
    queue.clear();
    queue.flush();
    vi.runAllTimers();
    expect(write).not.toHaveBeenCalled();
  });
});
