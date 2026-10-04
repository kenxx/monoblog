/**
 * 照片墙：批量上传（前端生成 large/thumb 两档缩略图 + 原图，三份直传 S3）、
 * 说明与拍摄时间编辑、排序、设封面、删除。
 *
 * 排序说明：通过 PUT /api/admin/photos/:id 发送 { sort_order } 实现。
 * 若 Rust 侧暂不支持该字段，排序按钮会静默无效（见 client.ts PhotoPatch 注释）。
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router';
import { adminApi } from '../api/client';
import type { PhotoDto } from '../api/client';
import { Btn, EmptyState, ErrorText } from '../components/ui';
import { S3_NOT_CONFIGURED_MSG, uploadAlbumPhoto } from '../lib/upload';

function toLocalInput(iso: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function AlbumDetailPage() {
  const { id } = useParams();
  const albumId = Number(id);
  const fileRef = useRef<HTMLInputElement>(null);

  const [photos, setPhotos] = useState<PhotoDto[]>([]);
  const [albumName, setAlbumName] = useState('');
  const [error, setError] = useState('');
  const [uploading, setUploading] = useState<string[]>([]);
  const [uploadError, setUploadError] = useState('');
  const [busy, setBusy] = useState(false);

  const [editingId, setEditingId] = useState<number | null>(null);
  const [editCaption, setEditCaption] = useState('');
  const [editTakenAt, setEditTakenAt] = useState('');

  const load = useCallback(async () => {
    if (!Number.isInteger(albumId)) return;
    setError('');
    try {
      const [albumsRes, photosRes] = await Promise.all([
        adminApi.listAlbums(),
        adminApi.listPhotos(albumId),
      ]);
      setAlbumName(albumsRes.albums.find((a) => a.id === albumId)?.name ?? '');
      setPhotos(
        [...photosRes.photos].sort((a, b) => a.sort_order - b.sort_order || a.id - b.id),
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : '加载失败');
    }
  }, [albumId]);

  useEffect(() => {
    void load();
  }, [load]);

  /** 批量上传：每张照片生成三档 → 直传 → 登记为一条照片记录。 */
  async function onFiles(files: FileList | null) {
    if (!files || files.length === 0) return;
    const images = Array.from(files).filter((f) => f.type.startsWith('image/'));
    if (images.length === 0) {
      setUploadError('请选择图片文件');
      return;
    }
    setUploadError('');
    const names = images.map((f) => f.name);
    setUploading(names);
    try {
      for (const file of images) {
        setUploading((cur) => cur.map((n) => (n === file.name ? `${file.name}（处理中…）` : n)));
        const variants = await uploadAlbumPhoto(albumId, file, (step) =>
          setUploading((cur) => cur.map((n) => (n.startsWith(file.name) ? `${file.name}（${step}）` : n))),
        );
        await adminApi.addPhoto(albumId, {
          s3_key: variants.original.key,
          url: variants.large.url,
          thumb_url: variants.thumb.url,
          caption: '',
          taken_at: new Date(file.lastModified).toISOString(),
        });
        setUploading((cur) => cur.filter((n) => !n.startsWith(file.name)));
      }
      await load();
    } catch (err) {
      const msg = err instanceof Error ? err.message : '上传失败';
      setUploadError(msg === S3_NOT_CONFIGURED_MSG ? msg : `「${names[0]}」${msg}`);
      setUploading([]);
    } finally {
      if (fileRef.current) fileRef.current.value = '';
    }
  }

  async function saveEdit(p: PhotoDto) {
    setBusy(true);
    try {
      await adminApi.updatePhoto(p.id, {
        caption: editCaption.trim(),
        taken_at: editTakenAt ? new Date(editTakenAt).toISOString() : null,
      });
      setEditingId(null);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : '保存失败');
    } finally {
      setBusy(false);
    }
  }

  async function move(index: number, dir: -1 | 1) {
    const j = index + dir;
    if (j < 0 || j >= photos.length || busy) return;
    const a = photos[index];
    const b = photos[j];
    setBusy(true);
    try {
      await adminApi.updatePhoto(a.id, { sort_order: b.sort_order });
      await adminApi.updatePhoto(b.id, { sort_order: a.sort_order });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : '排序失败（后端可能暂不支持 sort_order）');
    } finally {
      setBusy(false);
    }
  }

  async function setCover(p: PhotoDto) {
    try {
      await adminApi.setAlbumCover(albumId, p.id);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : '设封面失败');
    }
  }

  async function remove(p: PhotoDto) {
    if (!window.confirm('删除这张照片？S3 上的文件不受影响。')) return;
    try {
      await adminApi.deletePhoto(p.id);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : '删除失败');
    }
  }

  if (!Number.isInteger(albumId)) return <ErrorText message="无效的相册 id" />;

  return (
    <div>
      <Link to="/albums" className="text-sm text-neutral-500 hover:underline">
        ← 相册
      </Link>
      <div className="mb-4 mt-1 flex items-center justify-between">
        <h1 className="text-xl font-bold">{albumName || '照片墙'}（{photos.length}）</h1>
        <div>
          <input
            ref={fileRef}
            type="file"
            accept="image/*"
            multiple
            className="hidden"
            onChange={(e) => void onFiles(e.target.files)}
          />
          <Btn variant="primary" onClick={() => fileRef.current?.click()} disabled={uploading.length > 0}>
            ＋ 上传照片
          </Btn>
        </div>
      </div>

      <ErrorText message={error} />
      {uploadError && (
        <div className="mb-3 rounded border border-red-200 bg-red-50 p-3 text-sm text-red-700">
          {uploadError}
        </div>
      )}
      {uploading.length > 0 && (
        <div className="mb-3 rounded border border-neutral-200 bg-white p-3 text-sm text-neutral-600">
          <div className="mb-1 font-medium">正在上传（{uploading.length}）…</div>
          <ul className="list-disc pl-5 text-xs">
            {uploading.map((n) => (
              <li key={n}>{n}</li>
            ))}
          </ul>
        </div>
      )}

      {photos.length === 0 && uploading.length === 0 ? (
        <EmptyState text="还没有照片，点击右上角上传" />
      ) : (
        <div className="grid grid-cols-2 gap-4 md:grid-cols-3 lg:grid-cols-4">
          {photos.map((p, i) => (
            <div key={p.id} className="overflow-hidden rounded border border-neutral-200 bg-white">
              <div className="relative aspect-square bg-neutral-100">
                <img
                  src={p.thumb_url || p.url}
                  alt={p.caption || `照片 ${p.id}`}
                  loading="lazy"
                  className="h-full w-full object-cover"
                />
              </div>
              <div className="p-2.5">
                {editingId === p.id ? (
                  <div className="space-y-2">
                    <input
                      value={editCaption}
                      onChange={(e) => setEditCaption(e.target.value)}
                      placeholder="一句话说明"
                      className="w-full rounded border border-neutral-300 px-2 py-1 text-sm"
                    />
                    <input
                      type="datetime-local"
                      value={editTakenAt}
                      onChange={(e) => setEditTakenAt(e.target.value)}
                      className="w-full rounded border border-neutral-300 px-2 py-1 text-sm"
                    />
                    <div className="flex gap-1">
                      <Btn variant="primary" disabled={busy} onClick={() => void saveEdit(p)}>
                        保存
                      </Btn>
                      <Btn onClick={() => setEditingId(null)}>取消</Btn>
                    </div>
                  </div>
                ) : (
                  <>
                    <p className="truncate text-sm" title={p.caption}>
                      {p.caption || <span className="text-neutral-400">（无说明）</span>}
                    </p>
                    <p className="text-xs text-neutral-500">
                      {p.taken_at ? new Date(p.taken_at).toLocaleString('zh-CN') : '未知拍摄时间'}
                    </p>
                    <div className="mt-2 flex flex-wrap gap-1">
                      <Btn
                        onClick={() => {
                          setEditingId(p.id);
                          setEditCaption(p.caption);
                          setEditTakenAt(toLocalInput(p.taken_at));
                        }}
                      >
                        编辑
                      </Btn>
                      <Btn disabled={i === 0 || busy} onClick={() => void move(i, -1)} title="上移">
                        ↑
                      </Btn>
                      <Btn disabled={i === photos.length - 1 || busy} onClick={() => void move(i, 1)} title="下移">
                        ↓
                      </Btn>
                      <Btn onClick={() => void setCover(p)}>设封面</Btn>
                      <Btn variant="danger" onClick={() => void remove(p)}>
                        删除
                      </Btn>
                    </div>
                  </>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
