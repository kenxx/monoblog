import { useState } from 'react';
import type { ReactNode } from 'react';
import { IconCheck, IconPencil, IconPlus, IconTrash, IconX } from '@tabler/icons-react';
import { adminApi } from '../../api/client';
import type { CategoryDto } from '../../api/client';
import { Btn, EmptyState, ErrorText, List, ListItem, Field, Input } from '../../components/ui';
import {
  CreationDialog,
  ManagementItemMeta,
  ManagementItemTitle,
  ManagementPage,
  ManagementRowActions,
  ManagementSearch,
} from '../../components/ManagementPage';
import { useCollection } from '../../lib/useCollection';
import { useCollectionEdit } from '../../lib/useCollectionEdit';

export function CategoryPanel({ filters }: { filters?: ReactNode }) {
  const collection = useCollection<CategoryDto>(async () =>
    [...(await adminApi.listCategories()).categories].sort((a, b) => a.sort_order - b.sort_order || a.id - b.id),
  );
  const { items, error, busy, load, mutate, isBusy, isActive } = collection;
  const edit = useCollectionEdit(collection, (id, name) => adminApi.updateCategory(id, { name }));
  const [createOpen, setCreateOpen] = useState(false);
  const [createError, setCreateError] = useState('');
  const [name, setName] = useState('');
  const [slug, setSlug] = useState('');
  const [search, setSearch] = useState('');
  const query = search.trim().toLowerCase();
  const visible = items.filter((item) => `${item.name} ${item.slug}`.toLowerCase().includes(query));

  async function create() {
    if (isBusy()) return;
    if (!name.trim()) {
      setCreateError('请输入分类名称');
      return;
    }
    setCreateError('');
    const success = await mutate(async () => {
      await adminApi.createCategory({ name: name.trim(), slug: slug.trim() || undefined });
      await load();
    }, setCreateError);
    if (success && isActive()) {
      setName('');
      setSlug('');
      setCreateOpen(false);
    }
  }

  async function remove(id: number, n: string) {
    if (isBusy()) return;
    if (!window.confirm(`删除分类「${n}」？其下文章将变为未分类。`)) return;
    await mutate(async () => {
      await adminApi.deleteCategory(id);
      await load();
    });
  }

  return (
    <ManagementPage
      title="内容管理"
      count={items.length}
      description="管理分类、标签与网站导航。"
      actions={
        <Btn
          variant="primary"
          icon={<IconPlus size={16} />}
          disabled={busy}
          onClick={() => {
            setCreateError('');
            setCreateOpen(true);
          }}
        >
          新建分类
        </Btn>
      }
      filters={
        <>
          {filters}
          <ManagementSearch
            label="搜索分类"
            value={search}
            onChange={setSearch}
            placeholder="搜索名称或 slug"
            disabled={busy}
          />
        </>
      }
    >
      <ErrorText message={error} />
      <CreationDialog
        title="新建分类"
        open={createOpen}
        busy={busy}
        onClose={() => {
          if (!isBusy()) setCreateOpen(false);
        }}
        onSubmit={() => void create()}
        submitLabel="创建分类"
        error={createError}
      >
        <Field label="名称">
          <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="如：技术" required />
        </Field>
        <Field label="slug（可选）">
          <Input value={slug} onChange={(e) => setSlug(e.target.value)} placeholder="tech" />
        </Field>
      </CreationDialog>
      {visible.length === 0 ? (
        <EmptyState text={query ? '没有符合条件的分类' : '暂无分类'} />
      ) : (
        <List>
          {visible.map((c) => (
            <ListItem
              key={c.id}
              className="flex flex-col items-start gap-3 sm:flex-row sm:items-center sm:justify-between"
            >
              <div className="min-w-0 w-full flex-1">
                {edit.editing === c.id ? (
                  <Input
                    aria-label="分类新名称"
                    value={edit.name}
                    disabled={busy}
                    onChange={(e) => edit.change(e.target.value)}
                    autoFocus
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') void edit.save();
                      if (e.key === 'Escape') edit.cancel();
                    }}
                  />
                ) : (
                  <>
                    <ManagementItemTitle>{c.name}</ManagementItemTitle>
                    <ManagementItemMeta className="truncate">{c.slug}</ManagementItemMeta>
                  </>
                )}
              </div>
              <ManagementRowActions>
                {edit.editing === c.id ? (
                  <>
                    <Btn
                      size="sm"
                      variant="primary"
                      icon={<IconCheck size={16} />}
                      disabled={busy}
                      onClick={() => void edit.save()}
                    >
                      确定
                    </Btn>
                    <Btn size="sm" icon={<IconX size={16} />} disabled={busy} onClick={edit.cancel}>
                      取消
                    </Btn>
                  </>
                ) : (
                  <>
                    <Btn size="sm" disabled={busy} icon={<IconPencil size={16} />} onClick={() => edit.begin(c)}>
                      改名
                    </Btn>
                    <Btn
                      size="sm"
                      variant="danger"
                      icon={<IconTrash size={16} />}
                      disabled={busy}
                      onClick={() => void remove(c.id, c.name)}
                    >
                      删除
                    </Btn>
                  </>
                )}
              </ManagementRowActions>
            </ListItem>
          ))}
        </List>
      )}
    </ManagementPage>
  );
}
