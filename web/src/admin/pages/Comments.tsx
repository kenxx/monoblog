import { useCallback, useEffect, useRef, useState } from 'react';
import { IconBan, IconCheck, IconListCheck, IconX } from '@tabler/icons-react';
import { adminApi } from '../api/client';
import type { CommentAction, CommentDto } from '../api/client';
import { Btn, Checkbox, EmptyState, ErrorText, List, ListItem, Select } from '../components/ui';
import {
  ManagementItemMeta,
  ManagementItemTitle,
  ManagementPage,
  ManagementRowActions,
  ManagementSearch,
  ManagementTabs,
} from '../components/ManagementPage';

type CommentStatus = 'pending' | 'approved' | 'rejected' | 'spam';
const TABS: readonly { value: CommentStatus; label: string }[] = [
  { value: 'pending', label: '待审' },
  { value: 'approved', label: '已通过' },
  { value: 'rejected', label: '已拒绝' },
  { value: 'spam', label: '垃圾' },
];

const ACTION_LABEL: Record<CommentAction, string> = {
  approve: '通过',
  reject: '拒绝',
  spam: '标记垃圾',
};

export function CommentsPage() {
  const [status, setStatus] = useState<CommentStatus>('pending');
  const [query, setQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [nextCursor, setNextCursor] = useState<number | null>(null);
  const [comments, setComments] = useState<CommentDto[]>([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState<number[]>([]);
  const [batchAction, setBatchAction] = useState<CommentAction>('approve');
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const requests = useRef(0);

  const term = query.trim().toLocaleLowerCase();
  const visibleComments = comments.filter(
    (comment) =>
      !term || `${comment.author_name}\n${comment.content}\n${comment.post_title}`.toLocaleLowerCase().includes(term),
  );
  const visibleIds = visibleComments.map((comment) => comment.id);
  const visibleSelected = selected.filter((id) => visibleIds.includes(id));

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedQuery(query.trim()), 300);
    return () => clearTimeout(timer);
  }, [query]);

  const load = useCallback(
    async (before?: number) => {
      const request = ++requests.current;
      setLoading(true);
      setError('');
      try {
        const res =
          before === undefined && !debouncedQuery
            ? await adminApi.listComments(status)
            : await adminApi.listComments(status, before, debouncedQuery || undefined);
        if (request !== requests.current) return;
        setComments((previous) => (before === undefined ? res.comments : [...previous, ...res.comments]));
        setNextCursor(res.next_cursor ?? null);
        if (before === undefined) setSelected([]);
      } catch (err) {
        if (request !== requests.current) return;
        setError(err instanceof Error ? err.message : '加载失败');
      } finally {
        if (request === requests.current) setLoading(false);
      }
    },
    [status, debouncedQuery],
  );

  useEffect(() => {
    setComments([]);
    setNextCursor(null);
    setSelected([]);
    void load();
    return () => {
      ++requests.current;
    };
  }, [load]);

  async function act(id: number, action: CommentAction) {
    if (busyRef.current || loading) return;
    busyRef.current = true;
    setBusy(true);
    setError('');
    try {
      if (action === 'approve') await adminApi.approveComment(id);
      else if (action === 'reject') await adminApi.rejectComment(id);
      else await adminApi.spamComment(id);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : '操作失败');
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  async function batch() {
    if (visibleSelected.length === 0 || busyRef.current || loading) return;
    if (!window.confirm(`确定对选中的 ${visibleSelected.length} 条评论执行「${ACTION_LABEL[batchAction]}」吗？`))
      return;
    busyRef.current = true;
    setBusy(true);
    setError('');
    try {
      await adminApi.batchComments(visibleSelected, batchAction);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : '批量操作失败');
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  function toggleSelect(id: number) {
    setSelected((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  }

  function toggleAll() {
    setSelected((prev) =>
      visibleIds.every((id) => prev.includes(id))
        ? prev.filter((id) => !visibleIds.includes(id))
        : [...new Set([...prev, ...visibleIds])],
    );
  }

  return (
    <ManagementPage
      title="评论"
      count={comments.length}
      description="审核读者评论与处理垃圾内容。"
      actions={
        <>
          <div className="w-40 shrink-0">
            <Select
              aria-label="批量评论操作"
              value={batchAction}
              disabled={busy || loading}
              onChange={(e) => setBatchAction(e.target.value as CommentAction)}
            >
              {(Object.keys(ACTION_LABEL) as CommentAction[]).map((a) => (
                <option key={a} value={a}>
                  {ACTION_LABEL[a]}
                </option>
              ))}
            </Select>
          </div>
          <Btn
            variant="primary"
            icon={<IconListCheck size={16} />}
            disabled={visibleSelected.length === 0 || busy || loading}
            onClick={() => void batch()}
          >
            批量操作（{visibleSelected.length}）
          </Btn>
        </>
      }
      filters={
        <>
          <ManagementTabs
            label="评论状态"
            value={status}
            options={TABS}
            disabled={busy}
            onChange={(next) => {
              if (busyRef.current) return;
              setSelected([]);
              setStatus(next);
            }}
          />
          <ManagementSearch
            label="搜索评论"
            value={query}
            onChange={setQuery}
            placeholder="搜索作者、内容或文章"
            disabled={busy}
          />
        </>
      }
    >
      <ErrorText message={error} />
      {loading ? (
        <p className="py-8 text-center text-sm text-neutral-500">加载中…</p>
      ) : visibleComments.length === 0 ? (
        <EmptyState text={comments.length === 0 ? '这个分组暂无评论' : '没有找到匹配的评论'} />
      ) : (
        <List>
          <ListItem className="flex items-center gap-2 bg-neutral-50 text-xs text-neutral-500">
            <Checkbox
              disabled={busy}
              checked={visibleSelected.length === visibleComments.length && visibleComments.length > 0}
              onChange={toggleAll}
            >
              全选
            </Checkbox>
          </ListItem>
          {visibleComments.map((c) => (
            <ListItem key={c.id} className="flex flex-col gap-3 md:flex-row md:items-start">
              <div className="flex min-w-0 flex-1 gap-3">
                <Checkbox
                  aria-label={`选择 ${c.author_name} 的评论`}
                  disabled={busy}
                  checked={selected.includes(c.id)}
                  onChange={() => toggleSelect(c.id)}
                  className="mt-1"
                />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-baseline gap-2">
                    <ManagementItemTitle className="min-w-0 max-w-full">{c.author_name}</ManagementItemTitle>
                    <ManagementItemMeta className="min-w-0 max-w-full [overflow-wrap:anywhere]">
                      评论于「{c.post_title}」
                    </ManagementItemMeta>
                    <ManagementItemMeta>{new Date(c.created_at).toLocaleString('zh-CN')}</ManagementItemMeta>
                  </div>
                  <p className="mt-1 whitespace-pre-wrap break-words text-sm text-neutral-700 [overflow-wrap:anywhere]">
                    {c.content}
                  </p>
                </div>
              </div>
              <ManagementRowActions className="pl-7 md:pl-0">
                {c.status === 'pending' && (
                  <>
                    <Btn
                      size="sm"
                      variant="primary"
                      icon={<IconCheck size={16} />}
                      disabled={busy}
                      onClick={() => void act(c.id, 'approve')}
                    >
                      通过
                    </Btn>
                    <Btn size="sm" icon={<IconX size={16} />} disabled={busy} onClick={() => void act(c.id, 'reject')}>
                      拒绝
                    </Btn>
                  </>
                )}
                {c.status !== 'spam' && (
                  <Btn
                    size="sm"
                    variant="danger"
                    icon={<IconBan size={16} />}
                    disabled={busy}
                    onClick={() => void act(c.id, 'spam')}
                  >
                    标记垃圾
                  </Btn>
                )}
                {c.status === 'approved' && (
                  <Btn size="sm" icon={<IconX size={16} />} disabled={busy} onClick={() => void act(c.id, 'reject')}>
                    下线
                  </Btn>
                )}
              </ManagementRowActions>
            </ListItem>
          ))}
        </List>
      )}
      {nextCursor !== null && (
        <Btn disabled={busy || loading} onClick={() => void load(nextCursor)}>
          {loading ? '加载中…' : '加载更多评论'}
        </Btn>
      )}
    </ManagementPage>
  );
}
