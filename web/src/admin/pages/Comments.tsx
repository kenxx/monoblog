import { useCallback, useEffect, useState } from 'react';
import { adminApi } from '../api/client';
import type { CommentAction, CommentDto, CommentStatus } from '../api/client';
import { Btn, EmptyState, ErrorText } from '../components/ui';

const TABS: { key: string; label: string }[] = [
  { key: 'pending', label: '待审' },
  { key: 'approved', label: '已通过' },
  { key: 'rejected', label: '已拒绝' },
  { key: 'spam', label: '垃圾' },
];

const ACTION_LABEL: Record<CommentAction, string> = {
  approve: '通过',
  reject: '拒绝',
  spam: '标记垃圾',
};

export function CommentsPage() {
  const [status, setStatus] = useState<string>('pending');
  const [comments, setComments] = useState<CommentDto[]>([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState<number[]>([]);
  const [batchAction, setBatchAction] = useState<CommentAction>('approve');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await adminApi.listComments(status);
      setComments(res.comments);
      setSelected([]);
    } catch (err) {
      setError(err instanceof Error ? err.message : '加载失败');
    } finally {
      setLoading(false);
    }
  }, [status]);

  useEffect(() => {
    void load();
  }, [load]);

  async function act(id: number, action: CommentAction) {
    setBusy(true);
    try {
      if (action === 'approve') await adminApi.approveComment(id);
      else if (action === 'reject') await adminApi.rejectComment(id);
      else await adminApi.spamComment(id);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : '操作失败');
    } finally {
      setBusy(false);
    }
  }

  async function batch() {
    if (selected.length === 0) return;
    if (!window.confirm(`确定对选中的 ${selected.length} 条评论执行「${ACTION_LABEL[batchAction]}」吗？`))
      return;
    setBusy(true);
    try {
      await adminApi.batchComments(selected, batchAction);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : '批量操作失败');
    } finally {
      setBusy(false);
    }
  }

  function toggleSelect(id: number) {
    setSelected((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  }

  function toggleAll() {
    setSelected((prev) => (prev.length === comments.length ? [] : comments.map((c) => c.id)));
  }

  return (
    <div>
      <h1 className="mb-4 text-xl font-bold">评论审核</h1>

      <div className="mb-3 flex flex-wrap items-center gap-2">
        <div className="flex rounded border border-neutral-300 bg-white text-sm">
          {TABS.map((t) => (
            <button
              key={t.key}
              onClick={() => setStatus(t.key)}
              className={`px-3 py-1.5 ${status === t.key ? 'bg-neutral-900 text-white' : 'text-neutral-600 hover:bg-neutral-100'}`}
            >
              {t.label}
            </button>
          ))}
        </div>
        <div className="ml-auto flex items-center gap-2">
          <select
            value={batchAction}
            onChange={(e) => setBatchAction(e.target.value as CommentAction)}
            className="rounded border border-neutral-300 px-2 py-1.5 text-sm"
          >
            {(Object.keys(ACTION_LABEL) as CommentAction[]).map((a) => (
              <option key={a} value={a}>
                {ACTION_LABEL[a]}
              </option>
            ))}
          </select>
          <Btn variant="primary" disabled={selected.length === 0 || busy} onClick={() => void batch()}>
            批量操作（{selected.length}）
          </Btn>
        </div>
      </div>

      <ErrorText message={error} />
      {loading ? (
        <p className="py-8 text-center text-sm text-neutral-500">加载中…</p>
      ) : comments.length === 0 ? (
        <EmptyState text="这个分组暂无评论" />
      ) : (
        <ul className="divide-y divide-neutral-200 rounded border border-neutral-200 bg-white">
          <li className="flex items-center gap-2 bg-neutral-50 px-4 py-2 text-xs text-neutral-500">
            <input
              type="checkbox"
              checked={selected.length === comments.length && comments.length > 0}
              onChange={toggleAll}
            />
            全选
          </li>
          {comments.map((c) => (
            <li key={c.id} className="flex gap-3 px-4 py-3">
              <input
                type="checkbox"
                checked={selected.includes(c.id)}
                onChange={() => toggleSelect(c.id)}
                className="mt-1"
              />
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-baseline gap-2 text-sm">
                  <span className="font-medium">{c.author_name}</span>
                  <span className="text-xs text-neutral-500">
                    评论于「{c.post_title}」
                  </span>
                  <span className="text-xs text-neutral-400">
                    {new Date(c.created_at).toLocaleString('zh-CN')}
                  </span>
                </div>
                <p className="mt-1 whitespace-pre-wrap text-sm text-neutral-700">{c.content}</p>
              </div>
              <div className="flex shrink-0 flex-col gap-1">
                {c.status === 'pending' && (
                  <>
                    <Btn variant="primary" disabled={busy} onClick={() => void act(c.id, 'approve')}>
                      通过
                    </Btn>
                    <Btn disabled={busy} onClick={() => void act(c.id, 'reject')}>
                      拒绝
                    </Btn>
                  </>
                )}
                {c.status !== 'spam' && (
                  <Btn variant="danger" disabled={busy} onClick={() => void act(c.id, 'spam')}>
                    标记垃圾
                  </Btn>
                )}
                {c.status === 'approved' && (
                  <Btn disabled={busy} onClick={() => void act(c.id, 'reject')}>
                    下线
                  </Btn>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
