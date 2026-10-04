/**
 * 写作台：标题、slug、分类、标签、摘要、正文一屏排完，
 * 顶部固定「保存草稿」与「发布」，离开未保存时提醒。
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useBlocker } from 'react-router';
import { ApiError, adminApi } from '../api/client';
import type { CategoryDto, PostDto, PostStatus, TagDto } from '../api/client';
import { MarkdownEditor } from '../components/MarkdownEditor';
import { Btn, ErrorText, Field, inputCls } from '../components/ui';

function slugify(title: string): string {
  return title
    .trim()
    .toLowerCase()
    .replace(/[\s_]+/g, '-')
    .replace(/[^\p{L}\p{N}-]+/gu, '')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
}

export function ArticleEditPage() {
  const { id } = useParams();
  const isNew = id === 'new' || id === undefined;
  const navigate = useNavigate();

  const [loading, setLoading] = useState(!isNew);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [saveError, setSaveError] = useState('');

  const [title, setTitle] = useState('');
  const [slug, setSlug] = useState('');
  const [slugTouched, setSlugTouched] = useState(false);
  const [categoryId, setCategoryId] = useState<string>('');
  const [tagIds, setTagIds] = useState<number[]>([]);
  const [summary, setSummary] = useState('');
  const [commentsEnabled, setCommentsEnabled] = useState(false);
  const [isPage, setIsPage] = useState(false);
  const [navOrder, setNavOrder] = useState(0);
  const [content, setContent] = useState('');
  const [status, setStatus] = useState<PostStatus>('draft');
  const [savedId, setSavedId] = useState<number | null>(null);

  const [categories, setCategories] = useState<CategoryDto[]>([]);
  const [allTags, setAllTags] = useState<TagDto[]>([]);
  const [dirty, setDirty] = useState(false);
  const dirtyRef = useRef(false);
  const markDirty = useCallback(() => {
    dirtyRef.current = true;
    setDirty(true);
  }, []);

  /* 离开未保存提醒：浏览器关闭/刷新 + 站内路由跳转 */
  useEffect(() => {
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (dirtyRef.current) e.preventDefault();
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, []);

  const blocker = useBlocker(dirty);
  useEffect(() => {
    if (blocker.state === 'blocked') {
      if (window.confirm('有未保存的修改，确定要离开吗？')) blocker.proceed();
      else blocker.reset();
    }
  }, [blocker]);

  /* 取数 */
  useEffect(() => {
    let alive = true;
    Promise.all([adminApi.listCategories(), adminApi.listTags()])
      .then(([c, t]) => {
        if (!alive) return;
        setCategories(c.categories);
        setAllTags(t.tags);
      })
      .catch(() => {});
    if (isNew) return;
    const numId = Number(id);
    if (!Number.isInteger(numId)) {
      setError('无效的文章 id');
      setLoading(false);
      return;
    }
    adminApi
      .getPost(numId)
      .then((p) => {
        if (!alive) return;
        setTitle(p.title);
        setSlug(p.slug);
        setSlugTouched(true);
        setCategoryId(p.category_id == null ? '' : String(p.category_id));
        setTagIds((p.tags ?? []).map((t) => t.id));
        setSummary(p.summary);
        setCommentsEnabled(p.comments_enabled);
        setIsPage(p.is_page);
        setNavOrder(p.nav_order);
        setContent(p.content_md);
        setStatus(p.status);
        setSavedId(p.id);
        setLoading(false);
      })
      .catch((err) => {
        if (!alive) return;
        setError(
          err instanceof ApiError && err.status === 404
            ? '文章不存在'
            : err instanceof Error
              ? err.message
              : '加载失败',
        );
        setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [id, isNew]);

  function onTitleChange(v: string) {
    setTitle(v);
    if (!slugTouched) setSlug(slugify(v));
    markDirty();
  }

  function toggleTag(tid: number) {
    setTagIds((prev) => (prev.includes(tid) ? prev.filter((x) => x !== tid) : [...prev, tid]));
    markDirty();
  }

  function buildInput(targetStatus: PostStatus) {
    return {
      title: title.trim(),
      slug: slug.trim() || undefined,
      content_md: content,
      summary: summary.trim(),
      category_id: categoryId === '' ? null : Number(categoryId),
      tags: tagIds,
      comments_enabled: commentsEnabled,
      is_page: isPage,
      nav_order: navOrder,
      status: targetStatus,
    };
  }

  /** 保存（新建或更新），返回文章 id，失败返回 null。 */
  async function save(targetStatus: PostStatus): Promise<number | null> {
    if (!title.trim()) {
      setSaveError('标题不能为空');
      return null;
    }
    setSaving(true);
    setSaveError('');
    try {
      let post: PostDto;
      if (savedId == null) {
        post = await adminApi.createPost(buildInput(targetStatus));
      } else {
        post = await adminApi.updatePost(savedId, buildInput(targetStatus));
      }
      setSavedId(post.id);
      setStatus(post.status);
      dirtyRef.current = false;
      setDirty(false);
      return post.id;
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : '保存失败');
      return null;
    } finally {
      setSaving(false);
    }
  }

  async function onSaveDraft() {
    await save('draft');
  }

  async function onPublish() {
    const pid = await save('published');
    if (pid == null) return;
    try {
      const post = await adminApi.publishPost(pid);
      setStatus(post.status);
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : '发布失败');
    }
  }

  async function onDelete() {
    if (savedId == null) return;
    if (!window.confirm(`确定删除「${title}」吗？删除后不可恢复。`)) return;
    try {
      await adminApi.deletePost(savedId);
      dirtyRef.current = false;
      setDirty(false);
      navigate('/articles');
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : '删除失败');
    }
  }

  if (loading) return <p className="py-10 text-center text-sm text-neutral-500">加载中…</p>;
  if (error) return <ErrorText message={error} />;

  return (
    <div>
      {/* 顶部固定操作栏 */}
      <div className="sticky top-0 z-10 -mx-4 border-b border-neutral-200 bg-neutral-50/95 px-4 py-2 backdrop-blur">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <Link to="/articles" className="shrink-0 text-sm text-neutral-500 hover:underline">
              ← 文章
            </Link>
            <span className="truncate text-sm font-medium">
              {isNew ? '新建文章' : title || '编辑文章'}
            </span>
            {dirty && <span className="shrink-0 text-xs text-amber-600">● 未保存</span>}
            <span className="shrink-0 rounded bg-neutral-100 px-2 py-0.5 text-xs text-neutral-600">
              {status === 'published' ? '已发布' : '草稿'}
            </span>
          </div>
          <div className="flex shrink-0 gap-2">
            {!isNew && (
              <Btn variant="danger" onClick={() => void onDelete()} disabled={saving}>
                删除
              </Btn>
            )}
            <Btn onClick={() => void onSaveDraft()} disabled={saving}>
              {saving ? '保存中…' : '保存草稿'}
            </Btn>
            <Btn variant="primary" onClick={() => void onPublish()} disabled={saving}>
              {saving ? '发布中…' : '发布'}
            </Btn>
          </div>
        </div>
      </div>

      <div className="mx-auto max-w-5xl pt-4">
        <ErrorText message={saveError} />

        <div className="grid gap-4 lg:grid-cols-[1fr_280px]">
          <div className="space-y-4">
            <Field label="标题">
              <input
                value={title}
                onChange={(e) => onTitleChange(e.target.value)}
                placeholder="文章标题"
                className={`${inputCls} text-base font-medium`}
              />
            </Field>
            <Field label="slug（链接地址，为空则自动生成）">
              <input
                value={slug}
                onChange={(e) => {
                  setSlug(e.target.value);
                  setSlugTouched(true);
                  markDirty();
                }}
                placeholder="my-first-post"
                className={`${inputCls} font-mono`}
              />
            </Field>
            <Field label="摘要（为空则自动截取正文）">
              <textarea
                value={summary}
                onChange={(e) => {
                  setSummary(e.target.value);
                  markDirty();
                }}
                rows={2}
                className={`${inputCls} resize-y`}
              />
            </Field>
            <MarkdownEditor
              value={content}
              onChange={(v) => {
                setContent(v);
                markDirty();
              }}
              disabled={saving}
            />
          </div>

          <aside className="space-y-4">
            <Field label="分类">
              <select
                value={categoryId}
                onChange={(e) => {
                  setCategoryId(e.target.value);
                  markDirty();
                }}
                className={inputCls}
              >
                <option value="">未分类</option>
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </Field>

            <div>
              <span className="mb-1 block text-sm font-medium text-neutral-700">标签</span>
              <div className="flex flex-wrap gap-1.5">
                {allTags.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => toggleTag(t.id)}
                    className={`rounded-full border px-2.5 py-1 text-xs ${
                      tagIds.includes(t.id)
                        ? 'border-neutral-900 bg-neutral-900 text-white'
                        : 'border-neutral-300 bg-white text-neutral-600 hover:border-neutral-500'
                    }`}
                  >
                    {t.name}
                  </button>
                ))}
                {allTags.length === 0 && (
                  <span className="text-xs text-neutral-400">
                    暂无标签，可去「内容管理」新建
                  </span>
                )}
              </div>
            </div>

            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={commentsEnabled}
                onChange={(e) => {
                  setCommentsEnabled(e.target.checked);
                  markDirty();
                }}
              />
              允许评论（需站点评论总开关也开启）
            </label>

            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={isPage}
                onChange={(e) => {
                  setIsPage(e.target.checked);
                  markDirty();
                }}
              />
              设为导航页（挂到站点导航）
            </label>

            {isPage && (
              <Field label="导航排序值（越小越靠前）">
                <input
                  type="number"
                  value={navOrder}
                  onChange={(e) => {
                    setNavOrder(Number(e.target.value) || 0);
                    markDirty();
                  }}
                  className={inputCls}
                />
              </Field>
            )}
          </aside>
        </div>
      </div>
    </div>
  );
}
