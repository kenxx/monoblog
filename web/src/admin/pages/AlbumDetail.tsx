/** 相册媒体列表：缩略图预览、拍摄/创建时间与照片信息编辑；封面在相册信息里选择。 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router';
import { IconArrowLeft, IconPencil, IconRefresh, IconUpload } from '@tabler/icons-react';
import { adminApi } from '../api/client';
import type { AlbumDto, PhotoDto } from '../api/client';
import { Btn, EmptyState, ErrorText, Field, Input } from '../components/ui';
import { AlbumMetadataDialog } from '../components/AlbumMetadataDialog';
import { AlbumPhotoDialog } from '../components/AlbumPhotoDialog';
import { AlbumCoverPicker } from '../components/AlbumCoverPicker';
import { AlbumPhotoList } from '../components/AlbumPhotoList';
import { CreationDialog } from '../components/CreationDialog';
import { photoTimestamp } from '../lib/photo-date';
import { useAlbumMetadataEditor } from './useAlbumMetadataEditor';
import { ManagementPage } from '../components/ManagementPage';
import { S3_NOT_CONFIGURED_MSG } from '../lib/upload';
import { planAlbumUploads, uploadAlbumMedia } from '../lib/album-media';

function toLocalInput(iso: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function AlbumDetailPage() {
  const { id } = useParams();
  return <AlbumDetail key={id} id={id} />;
}

function AlbumDetail({ id }: { id: string | undefined }) {
  const albumId = Number(id);
  const fileRef = useRef<HTMLInputElement>(null);

  const [photos, setPhotos] = useState<PhotoDto[]>([]);
  const [album, setAlbum] = useState<AlbumDto | null>(null);
  const [error, setError] = useState('');
  const [uploading, setUploading] = useState<string[]>([]);
  const [uploadError, setUploadError] = useState('');
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [loading, setLoading] = useState(true);
  const requests = useRef(0);
  const uploadingRef = useRef(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [editCaption, setEditCaption] = useState('');
  const [editTakenAt, setEditTakenAt] = useState('');
  const [photoError, setPhotoError] = useState('');
  const [viewingPhoto, setViewingPhoto] = useState<PhotoDto | null>(null);

  const load = useCallback(async () => {
    if (!Number.isSafeInteger(albumId) || albumId <= 0) return;
    const request = ++requests.current;
    setError('');
    try {
      const [albumsRes, photosRes] = await Promise.all([adminApi.listAlbums(), adminApi.listPhotos(albumId)]);
      if (request !== requests.current) return;
      setAlbum(albumsRes.albums.find((a) => a.id === albumId) ?? null);
      setPhotos([...photosRes.photos].sort((a, b) => photoTimestamp(b) - photoTimestamp(a) || b.id - a.id));
      return true;
    } catch (err) {
      if (request !== requests.current) return;
      setError(err instanceof Error ? err.message : '加载失败');
      return false;
    } finally {
      if (request === requests.current) setLoading(false);
    }
  }, [albumId]);

  const metadata = useAlbumMetadataEditor({
    onSaved: async () => {
      if ((await load()) === false) throw new Error('请重试加载相册');
    },
  });

  useEffect(() => {
    void load();
    return () => {
      ++requests.current;
    };
  }, [load]);

  /** 先校验整批文件并配对实况照片，逐项上传；部分成功也刷新。 */
  async function onFiles(files: FileList | null) {
    if (metadata.saving || busyRef.current || uploadingRef.current || !album || !files || files.length === 0) return;
    let items: ReturnType<typeof planAlbumUploads>;
    try {
      items = planAlbumUploads(Array.from(files));
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : '请选择支持的图片或视频文件');
      return;
    }
    setUploadError('');
    uploadingRef.current = true;
    const names = items.map((item) => item.name);
    setUploading(names);
    let currentName = '';
    try {
      for (const [index, item] of items.entries()) {
        currentName = item.name;
        setUploading([`${item.name}（处理中…）`, ...names.slice(index + 1)]);
        const variants = await uploadAlbumMedia(album.slug, item, (step) =>
          setUploading([`${item.name}（${step}）`, ...names.slice(index + 1)]),
        );
        await adminApi.addPhoto(albumId, {
          s3_key: variants.original.key,
          url: variants.large.url,
          thumb_url: variants.thumb.url,
          caption: '',
          media_type: variants.mediaType,
          original_url: variants.original.url,
          video_url: variants.video?.url ?? '',
          motion_original_url: variants.motionOriginal?.url ?? '',
          duration_ms: variants.durationMs ?? null,
        });
        setUploading(names.slice(index + 1));
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : '文件上传失败';
      setUploadError(msg === S3_NOT_CONFIGURED_MSG ? msg : `「${currentName}」${msg}`);
    } finally {
      // 部分上传成功后也刷新，以便显示已经登记的照片。
      await load();
      setUploading([]);
      uploadingRef.current = false;
      if (fileRef.current) fileRef.current.value = '';
    }
  }

  async function saveEdit(p: PhotoDto) {
    if (busyRef.current || metadata.saving || uploadingRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setPhotoError('');
    try {
      const updated = await adminApi.updatePhoto(p.id, {
        caption: editCaption.trim(),
        ...(editTakenAt !== toLocalInput(p.taken_at)
          ? { taken_at: editTakenAt ? new Date(editTakenAt).toISOString() : null }
          : {}),
      });
      setPhotos((current) =>
        current
          .map((photo) => (photo.id === updated.id ? updated : photo))
          .sort((a, b) => photoTimestamp(b) - photoTimestamp(a) || b.id - a.id),
      );
      setEditingId(null);
      await load();
    } catch (err) {
      setPhotoError(err instanceof Error ? err.message : '保存失败');
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  async function remove(p: PhotoDto) {
    if (busyRef.current || metadata.saving || uploadingRef.current) return;
    if (!window.confirm('删除这张照片？已上传的文件不受影响。')) return;
    busyRef.current = true;
    setBusy(true);
    try {
      await adminApi.deletePhoto(p.id);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : '删除失败');
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  if (!Number.isSafeInteger(albumId) || albumId <= 0) return <ErrorText message="无效的相册 id" />;

  return (
    <ManagementPage
      title={album?.name || '相册'}
      count={photos.length}
      description={album?.description || undefined}
      filters={
        <Link to="/albums" className="inline-flex items-center gap-1 text-sm text-neutral-500 hover:underline">
          <IconArrowLeft size={16} aria-hidden="true" /> 相册
        </Link>
      }
      actions={
        <>
          <Btn
            icon={<IconPencil size={16} />}
            disabled={loading || !album || busy || metadata.saving || uploading.length > 0}
            onClick={() => {
              if (album) metadata.open(album, photos);
            }}
          >
            编辑信息
          </Btn>
          <Input
            aria-label="选择相册图片或视频"
            ref={fileRef}
            type="file"
            accept="image/*,video/*,.heic,.heif,.tif,.tiff,.avif,.bmp,.apng,.mov,.mp4,.webm"
            multiple
            className="hidden"
            onChange={(e) => void onFiles(e.target.files)}
          />
          <Btn
            variant="primary"
            icon={<IconUpload size={16} />}
            onClick={() => fileRef.current?.click()}
            disabled={loading || !album || busy || metadata.saving || uploading.length > 0}
          >
            上传照片或视频
          </Btn>
        </>
      }
    >
      <AlbumMetadataDialog
        open={metadata.isOpen}
        name={metadata.name}
        description={metadata.description}
        busy={metadata.saving}
        error={metadata.error}
        onSubmit={() => void metadata.save()}
        onClose={metadata.close}
        onNameChange={metadata.setName}
        onDescriptionChange={metadata.setDescription}
      >
        <AlbumCoverPicker
          photos={metadata.photos}
          value={metadata.coverPhotoId}
          onChange={metadata.setCoverPhotoId}
          loading={metadata.photosLoading}
          error={metadata.photosError}
          onRetry={metadata.reloadPhotos}
          disabled={metadata.saving}
        />
      </AlbumMetadataDialog>
      <CreationDialog
        title="编辑照片信息"
        open={editingId !== null}
        busy={busy}
        error={photoError}
        onClose={() => {
          if (!busyRef.current) setEditingId(null);
        }}
        onSubmit={() => {
          const photo = photos.find((p) => p.id === editingId);
          if (photo) void saveEdit(photo);
        }}
        submitLabel="保存"
      >
        <Field label="照片说明">
          <Input
            value={editCaption}
            onChange={(event) => setEditCaption(event.target.value)}
            placeholder="一句话说明"
          />
        </Field>
        <Field label="拍摄时间" hint="没有拍摄时间时，列表显示照片的创建时间。">
          <Input type="datetime-local" value={editTakenAt} onChange={(event) => setEditTakenAt(event.target.value)} />
        </Field>
      </CreationDialog>
      {viewingPhoto && <AlbumPhotoDialog photo={viewingPhoto} onClose={() => setViewingPhoto(null)} />}
      <ErrorText message={error} />
      {error && (
        <Btn
          size="sm"
          icon={<IconRefresh size={16} />}
          disabled={busy || metadata.saving || uploading.length > 0}
          onClick={() => void load()}
        >
          重试加载
        </Btn>
      )}
      <p className="mb-4 text-xs text-neutral-500">
        支持图片、HEIC/TIFF 与 120 秒内的短视频，单个文件不超过 50 MB。Live Photo 请同时选择同名照片与 MOV 原件。
      </p>
      {uploadError && (
        <div className="mb-3 rounded border border-red-200 bg-red-50 p-3 text-sm text-red-700">{uploadError}</div>
      )}
      {uploading.length > 0 && (
        <div className="mb-3 rounded border border-neutral-200 bg-white p-3 text-sm text-neutral-600">
          <div className="mb-1 font-medium">正在上传（{uploading.length}）…</div>
          <ul className="list-disc pl-5 text-xs">
            {uploading.map((n, i) => (
              <li key={i}>{n}</li>
            ))}
          </ul>
        </div>
      )}

      {loading ? (
        <p className="py-8 text-center text-sm text-neutral-500">加载中…</p>
      ) : photos.length === 0 && uploading.length === 0 ? (
        <EmptyState text="还没有照片或视频，点击右上角上传" />
      ) : (
        <AlbumPhotoList
          photos={photos}
          disabled={busy || metadata.saving || uploading.length > 0}
          onView={setViewingPhoto}
          onDelete={(photo) => void remove(photo)}
          onEdit={(photo) => {
            setEditingId(photo.id);
            setEditCaption(photo.caption);
            setEditTakenAt(toLocalInput(photo.taken_at));
            setPhotoError('');
          }}
        />
      )}
    </ManagementPage>
  );
}
