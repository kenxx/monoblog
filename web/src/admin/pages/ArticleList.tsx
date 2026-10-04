import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router';
import { ApiError, adminApi } from '../api/client';
import type { PostDto } from '../api/client';
import { Btn, EmptyState, ErrorText } from '../components/ui';

const PAGE_SIZE = 20;
const STATUS_TABS: { key: string; label: string }[] = [
  { key: '', label: '全部' },
  { key: 'draft', label: '草稿' },
  { key: 'published', label: '已发布' },
];

export function ArticleListPage() {
  const [posts, setPosts] = useState<PostDto[]>([]);
  const [total, setTotal] = useState(0);
  const [status, setStatus] = useState('');
  const [q, setQ] = useState('');
  const [debouncedQ, setDebouncedQ] = useState('');
  const [page, setPage] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    const t = setTimeout(() => {
      setDebouncedQ(q.trim());
      setPage(0);
    }, 400);
    return () => clearTimeout(t);
  }, [q]);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await adminApi.listPosts({
        status: status || undefined,
        q: debouncedQ || undefined,
        limit: PAGE_SIZE,
        offset: page * PAGE_SIZE,
      });
      setPosts(res.posts);
      setTotal(res.total);
    } catch (err) {
      setError(err instanceof Error ? err.message : '加载失败');
    } finally {
      setLoading(false);
    }
  }, [status, debouncedQ, page]);

  useEffect(() => {
    void load();
  }, [load]);

  async function remove(id: number, title: string) {
    if (!window.confirm(`确定删除「${title}」吗？删除后不可恢复，其评论也会一并删除。`)) return;
    try {
      await adminApi.deletePost(id);
      void load();
    } catch (err) {
      alert(err instanceof Error ? err.message : '删除失败');
    }
  }

  async function togglePublish(p: PostDto) {
    try {
      if (p.status === 'published') await adminApi.unpublishPost(p.id);
      else await adminApi.publishPost(p.id);
      void load();
    } catch (err) {
      alert(err instanceof Error ? err.message : '操作失败');
    }
  }

  const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE));

  return (
    <div>
      <div className="mb-4 flex items-center justify-between">
        <h1 className="text-xl font-bold">文章（{total}）</h1>
        <Link
          to="/articles/new"
          className="rounded bg-neutral-900 px-3 py-1.5 text-sm text-white hover:bg-neutral-700"
        >
          ＋ 新建
        </Link>
      </div>

      <div className="mb-3 flex flex-wrap items-center gap-2">
        <div className="flex rounded border border-neutral-300 bg-white text-sm">
          {STATUS_TABS.map((t) => (
            <button
              key={t.key}
              onClick={() => {
                setStatus(t.key);
                setPage(0);
              }}
              className={`px-3 py-1.5 ${status === t.key ? 'bg-neutral-900 text-white' : 'text-neutral-600 hover:bg-neutral-100'}`}
            >
              {t.label}
            </button>
          ))}
        </div>
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="关键词搜索（标题 / 正文）"
          className="w-64 rounded border border-neutral-300 px-3 py-1.5 text-sm focus:border-neutral-500 focus:outline-none"
        />
      </div>

      <ErrorText message={error} />
      {loading ? (
        <p className="py-8 text-center text-sm text-neutral-500">加载中…</p>
      ) : posts.length === 0 ? (
        <EmptyState text="没有符合条件的文章" />
      ) : (
        <ul className="divide-y divide-neutral-200 rounded border border-neutral-200 bg-white">
          {posts.map((p) => (
            <li key={p.id} className="flex items-center justify-between gap-3 px-4 py-3">
              <div className="min-w-0 flex-1">
                <Link to={`/articles/${p.id}`} className="truncate font-medium hover:underline">
                  {p.title || '（无标题）'}
                </Link>
                <div className="mt-0.5 truncate text-xs text-neutral-500">
                  {p.slug}
                  {p.is_page ? ' · 导航页' : ''}
                  {p.summary ? ` · ${p.summary.slice(0, 40)}` : ''}
                </div>
              </div>
              <span
                className={`shrink-0 rounded px-2 py-0.5 text-xs ${
                  p.status === 'published'
                    ? 'bg-green-100 text-green-700'
                    : 'bg-neutral-100 text-neutral-600'
                }`}
              >
                {p.status === 'published' ? '已发布' : '草稿'}
              </span>
              <div className="flex shrink-0 gap-1">
                <Btn variant="ghost" onClick={() => void togglePublish(p)} title={p.status === 'published' ? '撤回为草稿' : '直接发布'}>
                  {p.status === 'published' ? '撤回' : '发布'}
                </Btn>
                <Btn variant="danger" onClick={() => void remove(p.id, p.title)}>
                  删除
                </Btn>
              </div>
            </li>
          ))}
        </ul>
      )}

      {pageCount > 1 && (
        <div className="mt-3 flex items-center justify-center gap-2 text-sm">
          <Btn disabled={page === 0} onClick={() => setPage((p) => p - 1)}>
            上一页
          </Btn>
          <span className="text-neutral-500">
            {page + 1} / {pageCount}
          </span>
          <Btn disabled={page + 1 >= pageCount} onClick={() => setPage((p) => p + 1)}>
            下一页
          </Btn>
        </div>
      )}
    </div>
  );
}
