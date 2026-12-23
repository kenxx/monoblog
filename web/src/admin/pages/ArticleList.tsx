import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import {
  IconArrowBackUp,
  IconChevronLeft,
  IconChevronRight,
  IconPlus,
  IconRefresh,
  IconSend,
  IconTrash,
} from '@tabler/icons-react';
import { adminApi, ApiError } from '../api/client';
import type { PostSummaryDto } from '../api/client';
import {
  articlePublicationMessages,
  useWebsitePublication,
  type PublicationAction,
} from '../lib/useWebsitePublication';
import { Btn, EmptyState, ErrorText, List, ListItem, buttonClassName } from '../components/ui';
import {
  ManagementPage,
  ManagementTabs,
  ManagementSearch,
  ManagementItemTitle,
  ManagementItemMeta,
  ManagementRowActions,
} from '../components/ManagementPage';

const PAGE_SIZE = 20;
const STATUS_TABS = [
  { value: '', label: '全部' },
  { value: 'draft', label: '草稿' },
  { value: 'published', label: '已发布' },
];

export function ArticleListPage() {
  const [posts, setPosts] = useState<PostSummaryDto[]>([]);
  const [total, setTotal] = useState(0);
  const [status, setStatus] = useState('');
  const [q, setQ] = useState('');
  const [debouncedQ, setDebouncedQ] = useState('');
  const [page, setPage] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const requests = useRef(0);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const mounted = useRef(true);
  const [actionError, setActionError] = useState('');
  const publication = useWebsitePublication(articlePublicationMessages);
  const { notice, setNotice, pending: pendingPublication, publish: publishWebsite } = publication;

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  useEffect(() => {
    const t = setTimeout(() => {
      setDebouncedQ(q.trim());
      setPage(0);
    }, 400);
    return () => clearTimeout(t);
  }, [q]);

  const load = useCallback(async () => {
    const request = ++requests.current;
    setLoading(true);
    setError('');
    try {
      const res = await adminApi.listPosts({
        status: status || undefined,
        q: debouncedQ || undefined,
        limit: PAGE_SIZE,
        offset: page * PAGE_SIZE,
      });
      if (request !== requests.current) return;
      setPosts(res.posts);
      setTotal(res.total);
      if (page > 0 && page * PAGE_SIZE >= res.total) {
        setPage(Math.max(0, Math.ceil(res.total / PAGE_SIZE) - 1));
      }
    } catch (err) {
      if (request !== requests.current) return;
      setError(err instanceof Error ? err.message : '加载失败');
    } finally {
      if (request === requests.current) setLoading(false);
    }
  }, [status, debouncedQ, page]);
  const loadRef = useRef(load);
  loadRef.current = load;

  useEffect(() => {
    setPosts([]);
    void load();
    return () => {
      ++requests.current;
    };
  }, [load]);

  async function changeContent(action: PublicationAction, change: () => Promise<unknown>, updateWebsite = true) {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setActionError('');
    publication.clearFeedback();
    try {
      await change();
      if (mounted.current) await loadRef.current();
      if (updateWebsite) await publishWebsite(action);
      else if (mounted.current) setNotice('草稿已删除');
    } catch (err) {
      if (mounted.current) {
        if (err instanceof ApiError && (err.status === 412 || err.status === 428)) {
          setActionError('文章已在其他地方更新。列表已重新加载，请确认最新状态后再操作。');
          await loadRef.current();
        } else {
          setActionError(err instanceof Error ? err.message : '操作失败');
        }
      }
    } finally {
      busyRef.current = false;
      if (mounted.current) setBusy(false);
    }
  }

  async function remove(p: PostSummaryDto) {
    if (busyRef.current) return;
    if (!window.confirm(`确定删除「${p.title}」吗？删除后不可恢复，其评论也会一并删除。`)) return;
    await changeContent(
      'deleted',
      () => adminApi.deletePost(p.id, p.revision),
      p.status === 'published' || pendingPublication !== null,
    );
  }

  async function togglePublish(p: PostSummaryDto) {
    await changeContent(p.status === 'published' ? 'withdrawn' : 'published', () =>
      p.status === 'published' ? adminApi.unpublishPost(p.id, p.revision) : adminApi.publishPost(p.id, p.revision),
    );
  }

  async function retryWebsite() {
    if (busyRef.current || pendingPublication === null) return;
    busyRef.current = true;
    setBusy(true);
    try {
      await publishWebsite(pendingPublication);
    } finally {
      busyRef.current = false;
      if (mounted.current) setBusy(false);
    }
  }

  const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE));

  return (
    <ManagementPage
      title="文章"
      count={total}
      description="写作、发布与管理文章。"
      actions={
        <Link to="/articles/new" className={buttonClassName('primary')}>
          <IconPlus size={16} aria-hidden="true" />
          新建文章
        </Link>
      }
      filters={
        <>
          <ManagementTabs
            label="文章状态"
            value={status}
            options={STATUS_TABS}
            disabled={busy}
            onChange={(value) => {
              setStatus(value);
              setPage(0);
            }}
          />
          <ManagementSearch label="搜索文章" value={q} disabled={busy} onChange={setQ} placeholder="搜索标题" />
        </>
      }
    >
      <p className="text-xs text-neutral-500">
        列表显示已保存的内容状态。查看实际上线版本或重试，请到
        <Link to="/settings" className="underline">
          网站发布设置
        </Link>
        。
      </p>
      <ErrorText message={error} />
      <ErrorText message={actionError || publication.error} />
      {notice && (
        <p role="status" className="text-sm text-green-700">
          {notice}
        </p>
      )}
      {pendingPublication && !busy && (
        <div>
          <Btn variant="primary" icon={<IconRefresh size={16} />} onClick={() => void retryWebsite()}>
            重试网站更新
          </Btn>
        </div>
      )}
      {loading ? (
        <p className="py-8 text-center text-sm text-neutral-500">加载中…</p>
      ) : posts.length === 0 ? (
        <EmptyState text="没有符合条件的文章" />
      ) : (
        <List>
          {posts.map((p) => (
            <ListItem
              key={p.id}
              className="flex flex-col items-start gap-3 sm:flex-row sm:items-center sm:justify-between"
            >
              <div className="min-w-0 w-full flex-1">
                <Link to={`/articles/${p.id}`} className="block hover:underline">
                  <ManagementItemTitle>{p.title || '（无标题）'}</ManagementItemTitle>
                </Link>
                <ManagementItemMeta className="truncate">
                  {p.slug}
                  {p.is_page ? ' · 导航页' : ''}
                  {p.summary ? ` · ${p.summary.slice(0, 40)}` : ''}
                </ManagementItemMeta>
              </div>
              <div className="flex w-full flex-wrap items-center justify-between gap-3 sm:w-auto sm:justify-end">
                <span
                  className={`shrink-0 rounded px-2 py-0.5 text-xs ${
                    p.status === 'published' ? 'bg-green-100 text-green-700' : 'bg-neutral-100 text-neutral-600'
                  }`}
                >
                  {p.status === 'published' ? '已标记发布' : '草稿'}
                </span>
                <ManagementRowActions>
                  <Btn
                    size="sm"
                    variant="ghost"
                    icon={p.status === 'published' ? <IconArrowBackUp size={16} /> : <IconSend size={16} />}
                    disabled={busy}
                    onClick={() => void togglePublish(p)}
                    title={p.status === 'published' ? '撤回为草稿' : '直接发布'}
                  >
                    {p.status === 'published' ? '撤回' : '发布'}
                  </Btn>
                  <Btn
                    size="sm"
                    variant="danger"
                    icon={<IconTrash size={16} />}
                    disabled={busy}
                    onClick={() => void remove(p)}
                  >
                    删除
                  </Btn>
                </ManagementRowActions>
              </div>
            </ListItem>
          ))}
        </List>
      )}

      {pageCount > 1 && (
        <div className="mt-3 flex items-center justify-center gap-2 text-sm">
          <Btn icon={<IconChevronLeft size={16} />} disabled={busy || page === 0} onClick={() => setPage((p) => p - 1)}>
            上一页
          </Btn>
          <span className="text-neutral-500">
            {page + 1} / {pageCount}
          </span>
          <Btn
            icon={<IconChevronRight size={16} />}
            disabled={busy || page + 1 >= pageCount}
            onClick={() => setPage((p) => p + 1)}
          >
            下一页
          </Btn>
        </div>
      )}
    </ManagementPage>
  );
}
