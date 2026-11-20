import { useEffect, useState } from 'react';

/** Open the preview renderer only when the user enters split mode. */
export function useSplitPreview(value: string, enabled: boolean) {
  const [html, setHtml] = useState('');
  const [error, setError] = useState('');
  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    const timer = setTimeout(() => {
      void (async () => {
        try {
          const { renderMarkdown } = await import('../../../lib/markdown');
          if (cancelled) return;
          const next = await renderMarkdown(value);
          if (!cancelled) {
            setHtml(next);
            setError('');
          }
        } catch {
          if (!cancelled) setError('预览渲染失败');
        }
      })();
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [value, enabled]);
  return { html, error };
}
