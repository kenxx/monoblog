import { useState } from 'react';
import type { ReactNode } from 'react';
import { IconArrowRight, IconCheck, IconGitMerge, IconPencil, IconPlus, IconTrash, IconX } from '@tabler/icons-react';
import { adminApi } from '../../api/client';
import type { TagDto } from '../../api/client';
import { Btn, EmptyState, ErrorText, List, ListItem, Field, Input, Select } from '../../components/ui';
import { Dialog } from '../../components/Dialog';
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

export function TagPanel({ filters }: { filters?: ReactNode }) {
  const collection = useCollection<TagDto>(async () => (await adminApi.listTags()).tags);
  const { items, error, busy, load, mutate, isBusy, isActive } = collection;
  const edit = useCollectionEdit(collection, (id, name) => adminApi.updateTag(id, { name }));
  const [createOpen, setCreateOpen] = useState(false);
  const [createError, setCreateError] = useState('');
  const [name, setName] = useState('');
  const [fromId, setFromId] = useState('');
  const [toId, setToId] = useState('');
  const [mergeOpen, setMergeOpen] = useState(false);
  const [mergeError, setMergeError] = useState('');
  const [search, setSearch] = useState('');
  const query = search.trim().toLowerCase();
  const visible = items.filter((item) => `${item.name} ${item.slug}`.toLowerCase().includes(query));

  async function create() {
    if (isBusy()) return;
    if (!name.trim()) {
      setCreateError('请输入标签名称');
      return;
    }
    setCreateError('');
    const success = await mutate(async () => {
      await adminApi.createTag({ name: name.trim() });
      await load();
    }, setCreateError);
    if (success && isActive()) {
      setName('');
      setCreateOpen(false);
    }
  }

  async function remove(id: number, n: string) {
    if (isBusy()) return;
    if (!window.confirm(`删除标签「${n}」？文章与它的关联会一并解除。`)) return;
    await mutate(async () => {
      await adminApi.deleteTag(id);
      await load();
    });
  }

  async function merge() {
    if (isBusy()) return;
    const from = Number(fromId);
    const to = Number(toId);
    if (!fromId || !toId || from === to) {
      setMergeError('请选择两个不同的标签进行合并');
      return;
    }
    const fromName = items.find((t) => t.id === from)?.name ?? '';
    const toName = items.find((t) => t.id === to)?.name ?? '';
    if (
      !window.confirm(
        `把标签「${fromName}」合并到「${toName}」？\n合并后「${fromName}」将被删除，其文章会改挂到「${toName}」。`,
      )
    )
      return;
    setMergeError('');
    const success = await mutate(async () => {
      await adminApi.mergeTags(from, to);
      await load();
    }, setMergeError);
    if (success && isActive()) {
      setFromId('');
      setToId('');
      setMergeOpen(false);
    }
  }

  return (
    <ManagementPage
      title="内容管理"
      count={items.length}
      description="管理分类、标签与网站导航。"
      actions={
        <>
          <Btn
            icon={<IconGitMerge size={16} />}
            disabled={busy || items.length < 2}
            onClick={() => {
              setMergeError('');
              setMergeOpen(true);
            }}
          >
            合并标签
          </Btn>
          <Btn
            variant="primary"
            icon={<IconPlus size={16} />}
            disabled={busy}
            onClick={() => {
              setCreateError('');
              setCreateOpen(true);
            }}
          >
            新建标签
          </Btn>
        </>
      }
      filters={
        <>
          {filters}
          <ManagementSearch
            label="搜索标签"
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
        title="新建标签"
        open={createOpen}
        busy={busy}
        onClose={() => {
          if (!isBusy()) setCreateOpen(false);
        }}
        onSubmit={() => void create()}
        submitLabel="创建标签"
        error={createError}
      >
        <Field label="名称">
          <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="如：随笔" required />
        </Field>
      </CreationDialog>

      {visible.length === 0 ? (
        <EmptyState text={query ? '没有符合条件的标签' : '暂无标签'} />
      ) : (
        <List>
          {visible.map((t) => (
            <ListItem
              key={t.id}
              className="flex flex-col items-start gap-3 sm:flex-row sm:items-center sm:justify-between"
            >
              <div className="min-w-0 w-full flex-1">
                {edit.editing === t.id ? (
                  <Input
                    aria-label="标签新名称"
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
                    <ManagementItemTitle>{t.name}</ManagementItemTitle>
                    <ManagementItemMeta className="truncate">{t.slug}</ManagementItemMeta>
                  </>
                )}
              </div>
              <ManagementRowActions>
                {edit.editing === t.id ? (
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
                    <Btn size="sm" disabled={busy} icon={<IconPencil size={16} />} onClick={() => edit.begin(t)}>
                      改名
                    </Btn>
                    <Btn
                      size="sm"
                      variant="danger"
                      icon={<IconTrash size={16} />}
                      disabled={busy}
                      onClick={() => void remove(t.id, t.name)}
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

      <Dialog
        title="标签合并"
        open={mergeOpen}
        onClose={() => {
          if (!isBusy()) setMergeOpen(false);
        }}
      >
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void merge();
          }}
        >
          <p className="mb-4 text-sm text-neutral-500">将一个标签的文章迁移到另一个标签，并删除原标签。</p>
          <ErrorText message={mergeError} />
          <fieldset
            disabled={busy}
            className="grid min-w-0 grid-cols-1 items-end gap-3 sm:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)]"
          >
            <Field label="被合并（将删除）" className="min-w-0">
              <Select value={fromId} onChange={(e) => setFromId(e.target.value)} required>
                <option value="">选择标签</option>
                {items.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </Select>
            </Field>
            <IconArrowRight
              size={18}
              aria-hidden="true"
              className="mx-auto rotate-90 text-neutral-400 sm:mb-2 sm:rotate-0"
            />
            <Field label="目标（保留）" className="min-w-0">
              <Select value={toId} onChange={(e) => setToId(e.target.value)} required>
                <option value="">选择标签</option>
                {items.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </Select>
            </Field>
          </fieldset>
          <div className="mt-5 flex justify-end gap-2">
            <Btn
              disabled={busy}
              onClick={() => {
                if (!isBusy()) setMergeOpen(false);
              }}
            >
              取消
            </Btn>
            <Btn type="submit" variant="primary" icon={<IconGitMerge size={16} />} disabled={busy}>
              {busy ? '合并中…' : '合并'}
            </Btn>
          </div>
        </form>
      </Dialog>
    </ManagementPage>
  );
}
