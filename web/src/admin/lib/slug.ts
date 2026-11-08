import { useEffect, useRef, useState } from 'react';
import { adminApi } from '../api/client';

export function hasChinese(value: string): boolean {
  return /\p{Script=Han}/u.test(value);
}

/** 英文标题可立即预览；中文交给 Rust 的同一套拼音算法。 */
export function asciiSlug(title: string): string {
  if (hasChinese(title)) return '';
  return title
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .slice(0, 200)
    .replace(/^-|-$/g, '');
}

export function useSlugPreview(
  title: string,
  enabled: boolean,
  generation: number,
  onResolved: (title: string, slug: string) => void,
) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const resolved = useRef(onResolved);
  resolved.current = onResolved;

  useEffect(() => {
    setError('');
    if (!enabled || !hasChinese(title)) {
      setLoading(false);
      return;
    }
    let alive = true;
    setLoading(true);
    const timer = setTimeout(() => {
      adminApi
        .previewSlug(title)
        .then(({ slug }) => {
          if (alive) resolved.current(title, slug);
        })
        .catch(() => {
          if (alive) setError('拼音预览暂时不可用，可点击自动生成重试，或手动填写 slug。');
        })
        .finally(() => {
          if (alive) setLoading(false);
        });
    }, 250);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [title, enabled, generation]);

  return { loading, error };
}
