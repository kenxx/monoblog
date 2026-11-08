import { useState } from 'react';
import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { IconArrowDown, IconArrowUp, IconPlus } from '@tabler/icons-react';
import { adminApi } from '../../api/client';
import type { PostDto } from '../../api/client';
import { Btn, EmptyState, ErrorText, List, ListItem, buttonClassName } from '../../components/ui';
import {
  ManagementItemMeta,
  ManagementItemTitle,
  ManagementPage,
  ManagementRowActions,
  ManagementSearch,
} from '../../components/ManagementPage';
import { useCollection } from '../../lib/useCollection';

export function NavPagePanel({ filters }: { filters?: ReactNode }) {
  const {
    items: pages,
    error,
    busy,
    load,
    mutate,
    isBusy,
    replaceItems,
  } = useCollection<PostDto>(async () =>
    [...(await adminApi.listPages()).pages].sort((a, b) => a.nav_order - b.nav_order || a.id - b.id),
  );
  const [search, setSearch] = useState('');
  const query = search.trim().toLowerCase();
  const visible = pages
    .map((page, index) => ({ page, index }))
    .filter(({ page }) => `${page.title} ${page.slug}`.toLowerCase().includes(query));

  /** 一次提交全量顺序；服务端校验当前页面集合并原子重新编号。 */
  async function move(index: number, dir: -1 | 1) {
    const j = index + dir;
    if (j < 0 || j >= pages.length || isBusy()) return;
    const ordered = [...pages];
    [ordered[index], ordered[j]] = [ordered[j], ordered[index]];
    await mutate(async () => {
      try {
        const result = await adminApi.reorderPages(ordered.map((page) => page.id));
        replaceItems(result.pages);
      } catch (error) {
        await load();
        throw error;
      }
    });
  }

  return (
    <ManagementPage
      title="内容管理"
      count={pages.length}
      description="管理分类、标签与网站导航。"
      actions={
        <Link to="/articles/new" className={buttonClassName('primary')}>
          <IconPlus size={16} aria-hidden="true" />
          新建文章
        </Link>
      }
      filters={
        <>
          {filters}
          <ManagementSearch
            label="搜索导航页"
            value={search}
            onChange={setSearch}
            placeholder="搜索标题或 slug"
            disabled={busy}
          />
        </>
      }
    >
      <p className="mb-3 text-xs text-neutral-500">
        在文章编辑页勾选「设为导航页」即可添加；上下移动可调整网站导航顺序。
      </p>
      <ErrorText message={error} />
      {visible.length === 0 ? (
        <EmptyState text={query ? '没有符合条件的导航页' : '暂无导航页，去文章编辑页勾选「设为导航页」即可添加'} />
      ) : (
        <List>
          {visible.map(({ page: p, index }) => (
            <ListItem
              key={p.id}
              className="flex flex-col items-start gap-3 sm:flex-row sm:items-center sm:justify-between"
            >
              <div className="min-w-0 w-full flex-1">
                <ManagementItemTitle>
                  <Link to={`/articles/${p.id}`} className="hover:underline">
                    {p.title || '（无标题）'}
                  </Link>
                </ManagementItemTitle>
                <ManagementItemMeta className="truncate">
                  #{index + 1} · /{p.slug}
                </ManagementItemMeta>
              </div>
              <ManagementRowActions>
                <Btn
                  size="sm"
                  icon={<IconArrowUp size={16} />}
                  disabled={index === 0 || busy}
                  onClick={() => void move(index, -1)}
                >
                  上移
                </Btn>
                <Btn
                  size="sm"
                  icon={<IconArrowDown size={16} />}
                  disabled={index === pages.length - 1 || busy}
                  onClick={() => void move(index, 1)}
                >
                  下移
                </Btn>
              </ManagementRowActions>
            </ListItem>
          ))}
        </List>
      )}
    </ManagementPage>
  );
}
