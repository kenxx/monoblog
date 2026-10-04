/**
 * 内容管理：分类 / 标签列表（改名、删除、标签合并）与导航页排序。
 * 导航页排序：按 nav_order 升序排列，用上移/下移交换相邻两项的 nav_order。
 */
import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router';
import { adminApi } from '../api/client';
import type { CategoryDto, PostDto, TagDto } from '../api/client';
import { Btn, EmptyState, ErrorText, Field, inputCls } from '../components/ui';

type Tab = 'categories' | 'tags' | 'pages';

export function ContentPage() {
  const [tab, setTab] = useState<Tab>('categories');
  return (
    <div>
      <h1 className="mb-4 text-xl font-bold">内容管理</h1>
      <div className="mb-4 flex gap-1 rounded border border-neutral-300 bg-white p-1 text-sm">
        {(
          [
            ['categories', '分类'],
            ['tags', '标签'],
            ['pages', '导航页'],
          ] as [Tab, string][]
        ).map(([k, label]) => (
          <button
            key={k}
            onClick={() => setTab(k)}
            className={`flex-1 rounded px-3 py-1.5 ${tab === k ? 'bg-neutral-900 text-white' : 'text-neutral-600 hover:bg-neutral-100'}`}
          >
            {label}
          </button>
        ))}
      </div>
      {tab === 'categories' && <CategoryPanel />}
      {tab === 'tags' && <TagPanel />}
      {tab === 'pages' && <NavPagePanel />}
    </div>
  );
}

/* ---------------- 分类 ---------------- */

function CategoryPanel() {
  const [items, setItems] = useState<CategoryDto[]>([]);
  const [error, setError] = useState('');
  const [name, setName] = useState('');
  const [slug, setSlug] = useState('');
  const [editing, setEditing] = useState<number | null>(null);
  const [editName, setEditName] = useState('');

  const load = useCallback(async () => {
    setError('');
    try {
      const res = await adminApi.listCategories();
      setItems([...res.categories].sort((a, b) => a.sort_order - b.sort_order || a.id - b.id));
    } catch (err) {
      setError(err instanceof Error ? err.message : '加载失败');
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function create() {
    if (!name.trim()) return;
    try {
      await adminApi.createCategory({ name: name.trim(), slug: slug.trim() || undefined });
      setName('');
      setSlug('');
      void load();
    } catch (err) {
      setError(err instanceof Error ? err.message : '创建失败');
    }
  }

  async function rename(id: number) {
    if (!editName.trim()) return;
    try {
      await adminApi.updateCategory(id, { name: editName.trim() });
      setEditing(null);
      void load();
    } catch (err) {
      setError(err instanceof Error ? err.message : '改名失败');
    }
  }

  async function remove(id: number, n: string) {
    if (!window.confirm(`删除分类「${n}」？其下文章将变为未分类。`)) return;
    try {
      await adminApi.deleteCategory(id);
      void load();
    } catch (err) {
      setError(err instanceof Error ? err.message : '删除失败');
    }
  }

  return (
    <div>
      <ErrorText message={error} />
      <div className="mb-4 flex flex-wrap items-end gap-2">
        <Field label="名称">
          <input value={name} onChange={(e) => setName(e.target.value)} className={inputCls} placeholder="如：技术" />
        </Field>
        <Field label="slug（可选）">
          <input value={slug} onChange={(e) => setSlug(e.target.value)} className={inputCls} placeholder="tech" />
        </Field>
        <Btn variant="primary" onClick={() => void create()}>
          新建分类
        </Btn>
      </div>
      {items.length === 0 ? (
        <EmptyState text="暂无分类" />
      ) : (
        <ul className="divide-y divide-neutral-200 rounded border border-neutral-200 bg-white">
          {items.map((c) => (
            <li key={c.id} className="flex items-center justify-between gap-3 px-4 py-2.5">
              <div className="min-w-0">
                {editing === c.id ? (
                  <input
                    value={editName}
                    onChange={(e) => setEditName(e.target.value)}
                    className={inputCls}
                    autoFocus
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') void rename(c.id);
                      if (e.key === 'Escape') setEditing(null);
                    }}
                  />
                ) : (
                  <>
                    <span className="font-medium">{c.name}</span>
                    <span className="ml-2 text-xs text-neutral-500">{c.slug}</span>
                  </>
                )}
              </div>
              <div className="flex shrink-0 gap-1">
                {editing === c.id ? (
                  <>
                    <Btn variant="primary" onClick={() => void rename(c.id)}>
                      确定
                    </Btn>
                    <Btn onClick={() => setEditing(null)}>取消</Btn>
                  </>
                ) : (
                  <>
                    <Btn
                      onClick={() => {
                        setEditing(c.id);
                        setEditName(c.name);
                      }}
                    >
                      改名
                    </Btn>
                    <Btn variant="danger" onClick={() => void remove(c.id, c.name)}>
                      删除
                    </Btn>
                  </>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/* ---------------- 标签 ---------------- */

function TagPanel() {
  const [items, setItems] = useState<TagDto[]>([]);
  const [error, setError] = useState('');
  const [name, setName] = useState('');
  const [editing, setEditing] = useState<number | null>(null);
  const [editName, setEditName] = useState('');
  const [fromId, setFromId] = useState('');
  const [toId, setToId] = useState('');

  const load = useCallback(async () => {
    setError('');
    try {
      const res = await adminApi.listTags();
      setItems(res.tags);
    } catch (err) {
      setError(err instanceof Error ? err.message : '加载失败');
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function create() {
    if (!name.trim()) return;
    try {
      await adminApi.createTag({ name: name.trim() });
      setName('');
      void load();
    } catch (err) {
      setError(err instanceof Error ? err.message : '创建失败');
    }
  }

  async function rename(id: number) {
    if (!editName.trim()) return;
    try {
      await adminApi.updateTag(id, { name: editName.trim() });
      setEditing(null);
      void load();
    } catch (err) {
      setError(err instanceof Error ? err.message : '改名失败');
    }
  }

  async function remove(id: number, n: string) {
    if (!window.confirm(`删除标签「${n}」？文章与它的关联会一并解除。`)) return;
    try {
      await adminApi.deleteTag(id);
      void load();
    } catch (err) {
      setError(err instanceof Error ? err.message : '删除失败');
    }
  }

  async function merge() {
    const from = Number(fromId);
    const to = Number(toId);
    if (!fromId || !toId || from === to) {
      setError('请选择两个不同的标签进行合并');
      return;
    }
    const fromName = items.find((t) => t.id === from)?.name ?? '';
    const toName = items.find((t) => t.id === to)?.name ?? '';
    if (!window.confirm(`把标签「${fromName}」合并到「${toName}」？\n合并后「${fromName}」将被删除，其文章会改挂到「${toName}」。`))
      return;
    try {
      await adminApi.mergeTags(from, to);
      setFromId('');
      setToId('');
      void load();
    } catch (err) {
      setError(err instanceof Error ? err.message : '合并失败');
    }
  }

  return (
    <div>
      <ErrorText message={error} />
      <div className="mb-4 flex flex-wrap items-end gap-2">
        <Field label="名称">
          <input value={name} onChange={(e) => setName(e.target.value)} className={inputCls} placeholder="如：随笔" />
        </Field>
        <Btn variant="primary" onClick={() => void create()}>
          新建标签
        </Btn>
      </div>

      {items.length === 0 ? (
        <EmptyState text="暂无标签" />
      ) : (
        <ul className="divide-y divide-neutral-200 rounded border border-neutral-200 bg-white">
          {items.map((t) => (
            <li key={t.id} className="flex items-center justify-between gap-3 px-4 py-2.5">
              <div className="min-w-0">
                {editing === t.id ? (
                  <input
                    value={editName}
                    onChange={(e) => setEditName(e.target.value)}
                    className={inputCls}
                    autoFocus
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') void rename(t.id);
                      if (e.key === 'Escape') setEditing(null);
                    }}
                  />
                ) : (
                  <>
                    <span className="font-medium">{t.name}</span>
                    <span className="ml-2 text-xs text-neutral-500">{t.slug}</span>
                  </>
                )}
              </div>
              <div className="flex shrink-0 gap-1">
                {editing === t.id ? (
                  <>
                    <Btn variant="primary" onClick={() => void rename(t.id)}>
                      确定
                    </Btn>
                    <Btn onClick={() => setEditing(null)}>取消</Btn>
                  </>
                ) : (
                  <>
                    <Btn
                      onClick={() => {
                        setEditing(t.id);
                        setEditName(t.name);
                      }}
                    >
                      改名
                    </Btn>
                    <Btn variant="danger" onClick={() => void remove(t.id, t.name)}>
                      删除
                    </Btn>
                  </>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}

      <div className="mt-6 rounded border border-neutral-200 bg-white p-4">
        <h2 className="mb-2 text-sm font-bold">标签合并</h2>
        <p className="mb-2 text-xs text-neutral-500">
          把一个标签的全部文章迁移到另一个标签，并删除被合并的标签。
        </p>
        <div className="flex flex-wrap items-end gap-2">
          <Field label="被合并（将删除）">
            <select value={fromId} onChange={(e) => setFromId(e.target.value)} className={inputCls}>
              <option value="">选择标签</option>
              {items.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          </Field>
          <span className="pb-2 text-neutral-400">→</span>
          <Field label="目标（保留）">
            <select value={toId} onChange={(e) => setToId(e.target.value)} className={inputCls}>
              <option value="">选择标签</option>
              {items.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          </Field>
          <Btn variant="primary" onClick={() => void merge()}>
            合并
          </Btn>
        </div>
      </div>
    </div>
  );
}

/* ---------------- 导航页 ---------------- */

function NavPagePanel() {
  const [pages, setPages] = useState<PostDto[]>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setError('');
    try {
      const res = await adminApi.listPages();
      setPages([...res.posts].sort((a, b) => a.nav_order - b.nav_order || a.id - b.id));
    } catch (err) {
      setError(err instanceof Error ? err.message : '加载失败');
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  /** 上移/下移：交换相邻两项的 nav_order 并写回。 */
  async function move(index: number, dir: -1 | 1) {
    const j = index + dir;
    if (j < 0 || j >= pages.length || busy) return;
    const a = pages[index];
    const b = pages[j];
    setBusy(true);
    try {
      await adminApi.updatePost(a.id, { nav_order: b.nav_order });
      await adminApi.updatePost(b.id, { nav_order: a.nav_order });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : '排序失败');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <p className="mb-3 text-sm text-neutral-500">
        导航页是在编辑页勾选「设为导航页」的文章。这里的顺序决定它们在站点导航中的排列顺序（nav_order
        越小越靠前）。
      </p>
      <ErrorText message={error} />
      {pages.length === 0 ? (
        <EmptyState text="暂无导航页，去文章编辑页勾选「设为导航页」即可添加" />
      ) : (
        <ul className="divide-y divide-neutral-200 rounded border border-neutral-200 bg-white">
          {pages.map((p, i) => (
            <li key={p.id} className="flex items-center justify-between gap-3 px-4 py-2.5">
              <div className="min-w-0">
                <span className="mr-2 text-xs text-neutral-400">#{i + 1}</span>
                <Link to={`/articles/${p.id}`} className="font-medium hover:underline">
                  {p.title}
                </Link>
                <span className="ml-2 text-xs text-neutral-500">/{p.slug}</span>
              </div>
              <div className="flex shrink-0 gap-1">
                <Btn disabled={i === 0 || busy} onClick={() => void move(i, -1)}>
                  ↑ 上移
                </Btn>
                <Btn disabled={i === pages.length - 1 || busy} onClick={() => void move(i, 1)}>
                  ↓ 下移
                </Btn>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
