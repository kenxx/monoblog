// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useSplitPreview } from './useSplitPreview';

const renderMarkdown = vi.hoisted(() => vi.fn<(source: string) => Promise<string>>());
vi.mock('../../../lib/markdown', () => ({ renderMarkdown }));

let root: ReturnType<typeof createRoot>;
let container: HTMLElement;
beforeEach(() => {
  vi.useFakeTimers();
  renderMarkdown.mockReset();
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  container = document.createElement('div');
  root = createRoot(container);
});

afterEach(async () => {
  await act(() => root.unmount());
  vi.useRealTimers();
});

function Preview({ source, enabled }: { source: string; enabled: boolean }) {
  const { html, error } = useSplitPreview(source, enabled);
  return <output>{error || html}</output>;
}

async function show(source: string, enabled: boolean) {
  await act(() => root.render(<Preview source={source} enabled={enabled} />));
}

async function debounce() {
  await act(() => vi.advanceTimersByTimeAsync(250));
  await vi.waitFor(() => expect(renderMarkdown).toHaveBeenCalled(), { timeout: 1000 });
}

describe('split preview renderer', () => {
  it('does not render while disabled or when split mode closes during debounce', async () => {
    await show('initial', false);
    await act(() => vi.advanceTimersByTimeAsync(250));
    await show('initial', true);
    await show('initial', false);
    await act(() => vi.advanceTimersByTimeAsync(250));
    expect(renderMarkdown).not.toHaveBeenCalled();
  });

  it('ignores a late result from a superseded render', async () => {
    let finish: (html: string) => void = () => undefined;
    renderMarkdown
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finish = resolve;
          }),
      )
      .mockResolvedValueOnce('new result');
    await show('old', true);
    await debounce();
    await show('new', true);
    await act(() => vi.advanceTimersByTimeAsync(250));
    expect(container.textContent).toBe('new result');
    await act(() => finish('old result'));
    expect(container.textContent).toBe('new result');
  });

  it('clears a preview error after a later render succeeds', async () => {
    renderMarkdown.mockRejectedValueOnce(new Error('broken preview')).mockResolvedValueOnce('recovered');
    await show('broken', true);
    await debounce();
    expect(container.textContent).toBe('预览渲染失败');
    await show('valid', true);
    await act(() => vi.advanceTimersByTimeAsync(250));
    expect(container.textContent).toBe('recovered');
  });
});
