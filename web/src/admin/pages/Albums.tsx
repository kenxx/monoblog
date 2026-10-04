import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router';
import { adminApi } from '../api/client';
import type { AlbumDto } from '../api/client';
import { Btn, EmptyState, ErrorText, Field, inputCls } from '../components/ui';

export function AlbumsPage() {
  const [albums, setAlbums] = useState<AlbumDto[]>([]);
  const [error, setError] = useState('');
  const [name, setName] = useState('');
  const [editing, setEditing] = useState<number | null>(null);
  const [editName, setEditName] = useState('');

  const load = useCallback(async () => {
    setError('');
    try {
      const res = await adminApi.listAlbums();
      setAlbums(res.albums);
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
      await adminApi.createAlbum({ name: name.trim() });
      setName('');
      void load();
    } catch (err) {
      setError(err instanceof Error ? err.message : '创建失败');
    }
  }

  async function rename(id: number) {
    if (!editName.trim()) return;
    try {
      await adminApi.updateAlbum(id, { name: editName.trim() });
      setEditing(null);
      void load();
    } catch (err) {
      setError(err instanceof Error ? err.message : '改名失败');
    }
  }

  async function remove(id: number, n: string) {
    if (!window.confirm(`删除相册「${n}」？其中的照片记录会一并删除（S3 上的文件不受影响）。`)) return;
    try {
      await adminApi.deleteAlbum(id);
      void load();
    } catch (err) {
      setError(err instanceof Error ? err.message : '删除失败');
    }
  }

  return (
    <div>
      <h1 className="mb-4 text-xl font-bold">相册</h1>
      <ErrorText message={error} />

      <div className="mb-4 flex flex-wrap items-end gap-2">
        <Field label="相册名称">
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="如：2026 旅行"
            className={inputCls}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void create();
            }}
          />
        </Field>
        <Btn variant="primary" onClick={() => void create()}>
          新建相册
        </Btn>
      </div>

      {albums.length === 0 ? (
        <EmptyState text="暂无相册，新建一个开始上传吧" />
      ) : (
        <div className="grid grid-cols-2 gap-4 md:grid-cols-3">
          {albums.map((a) => (
            <div key={a.id} className="overflow-hidden rounded border border-neutral-200 bg-white">
              <Link to={`/albums/${a.id}`} className="block aspect-[4/3] bg-neutral-100">
                {a.cover_url ? (
                  <img src={a.cover_url} alt={a.name} className="h-full w-full object-cover" />
                ) : (
                  <div className="flex h-full items-center justify-center text-sm text-neutral-400">
                    暂无封面
                  </div>
                )}
              </Link>
              <div className="p-3">
                {editing === a.id ? (
                  <div className="flex gap-1">
                    <input
                      value={editName}
                      onChange={(e) => setEditName(e.target.value)}
                      className={inputCls}
                      autoFocus
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') void rename(a.id);
                        if (e.key === 'Escape') setEditing(null);
                      }}
                    />
                    <Btn variant="primary" onClick={() => void rename(a.id)}>
                      确定
                    </Btn>
                  </div>
                ) : (
                  <div className="flex items-center justify-between gap-2">
                    <Link to={`/albums/${a.id}`} className="truncate font-medium hover:underline">
                      {a.name}
                    </Link>
                    <span className="shrink-0 text-xs text-neutral-500">{a.photo_count} 张</span>
                  </div>
                )}
                {editing !== a.id && (
                  <div className="mt-2 flex gap-1">
                    <Btn
                      onClick={() => {
                        setEditing(a.id);
                        setEditName(a.name);
                      }}
                    >
                      改名
                    </Btn>
                    <Btn variant="danger" onClick={() => void remove(a.id, a.name)}>
                      删除
                    </Btn>
                  </div>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
