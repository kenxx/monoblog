import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { IconPlus } from '@tabler/icons-react';
import { ApiError, adminApi } from '../api/client';
import type { TagDto } from '../api/client';
import { Btn, ErrorText, Input } from './ui';

interface ArticleTagsProps {
  tags: TagDto[];
  selectedIds: number[];
  onToggle: (id: number) => void;
  onCreated: (tag: TagDto) => void;
  onBusyChange: (busy: boolean) => void;
  disabled: boolean;
  trailingAction?: ReactNode;
}

export function ArticleTags(props: ArticleTagsProps) {
  const { tags, selectedIds, disabled } = props;
  const titleId = useId();
  const [name, setName] = useState('');
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState('');
  const busyRef = useRef(false);
  const composingRef = useRef(false);
  const mountedRef = useRef(false);
  const latest = useRef(props);
  latest.current = props;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  function select(tag: TagDto) {
    const current = latest.current;
    if (current.tags.some((existing) => existing.id === tag.id)) {
      if (!current.selectedIds.includes(tag.id)) current.onToggle(tag.id);
    } else {
      current.onCreated(tag);
    }
  }

  async function create() {
    const trimmed = name.trim();
    if (disabled || busyRef.current || !trimmed) return;
    setError('');
    const existing = tags.find((tag) => tag.name === trimmed);
    if (existing) {
      busyRef.current = true;
      select(existing);
      setName('');
      queueMicrotask(() => {
        busyRef.current = false;
      });
      return;
    }
    busyRef.current = true;
    setCreating(true);
    latest.current.onBusyChange(true);
    try {
      let tag: TagDto;
      try {
        tag = await adminApi.createTag({ name: trimmed });
      } catch (err) {
        if (!mountedRef.current) return;
        if (!(err instanceof ApiError) || err.status !== 409) throw err;
        const refreshed = await adminApi.listTags();
        const matching = refreshed.tags.find((candidate) => candidate.name === trimmed);
        if (!matching) throw err;
        tag = matching;
      }
      if (!mountedRef.current) return;
      select(tag);
      setName('');
    } catch (err) {
      if (mountedRef.current) setError(err instanceof Error ? err.message : '创建标签失败，请重试');
    } finally {
      busyRef.current = false;
      if (mountedRef.current) {
        setCreating(false);
        latest.current.onBusyChange(false);
      }
    }
  }

  const locked = disabled || creating;
  return (
    <div className="space-y-2">
      <div className="flex min-h-7 items-center gap-1.5">
        <span id={titleId} className="text-sm font-medium text-neutral-700">
          标签
        </span>
      </div>
      <fieldset disabled={locked} aria-busy={creating} aria-labelledby={titleId} className="min-w-0 space-y-2">
        <div className="grid min-h-9 grid-cols-[minmax(0,1fr)_auto] items-center gap-2">
          <div className="flex max-h-32 min-w-0 flex-wrap items-center gap-2 overflow-y-auto">
            {tags.map((tag) => (
              <Btn
                key={tag.id}
                size="sm"
                variant={selectedIds.includes(tag.id) ? 'selected' : 'chip'}
                disabled={locked}
                aria-pressed={selectedIds.includes(tag.id)}
                onClick={() => props.onToggle(tag.id)}
                className="max-w-full break-all"
              >
                {tag.name}
              </Btn>
            ))}
            {tags.length === 0 && <p className="text-xs text-neutral-500">暂无标签，可以在下方创建。</p>}
          </div>
          {props.trailingAction}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Input
            aria-label="新标签名称"
            placeholder="新标签名称"
            value={name}
            disabled={locked}
            className="min-w-0 flex-1"
            onChange={(event) => {
              setName(event.target.value);
              setError('');
            }}
            onCompositionStart={() => {
              composingRef.current = true;
            }}
            onCompositionEnd={() => {
              composingRef.current = false;
            }}
            onKeyDown={(event) => {
              if (
                event.key !== 'Enter' ||
                composingRef.current ||
                event.nativeEvent.isComposing ||
                event.nativeEvent.keyCode === 229
              )
                return;
              event.preventDefault();
              void create();
            }}
          />
          <Btn icon={<IconPlus size={16} />} disabled={locked || !name.trim()} onClick={() => void create()}>
            {creating ? '创建中…' : '创建并选中'}
          </Btn>
        </div>
        {error && (
          <div role="alert">
            <ErrorText message={error} />
          </div>
        )}
      </fieldset>
    </div>
  );
}
