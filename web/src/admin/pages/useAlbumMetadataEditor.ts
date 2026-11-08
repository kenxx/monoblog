import { useCallback, useEffect, useRef, useState } from 'react';
import { adminApi } from '../api/client';
import type { AlbumDto, PhotoDto } from '../api/client';

type EditableAlbum = Pick<AlbumDto, 'id' | 'name' | 'description' | 'cover_photo_id'>;
type Metadata = { name: string; description: string };
interface EditSession {
  albumId: number;
  metadata: Metadata;
  coverPhotoId: number | null;
}

/** 两个保存接口分别记录成功结果，失败重试只提交尚未保存的修改。 */
export function useAlbumMetadataEditor({ onSaved }: { onSaved: () => void | Promise<void> }) {
  const [isOpen, setIsOpen] = useState(false);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [coverPhotoId, setCoverPhotoId] = useState<number | null>(null);
  const [photos, setPhotos] = useState<PhotoDto[]>([]);
  const [photosLoading, setPhotosLoading] = useState(false);
  const [photosError, setPhotosError] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const session = useRef<EditSession | null>(null);
  const savingRef = useRef(false);
  const requests = useRef(0);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      ++requests.current;
      session.current = null;
    };
  }, []);

  const loadPhotos = useCallback(async (current: EditSession) => {
    const request = ++requests.current;
    setPhotosLoading(true);
    setPhotosError('');
    try {
      const result = await adminApi.listPhotos(current.albumId);
      if (alive.current && request === requests.current && session.current === current) {
        setPhotos([...result.photos].sort((a, b) => a.sort_order - b.sort_order || a.id - b.id));
      }
    } catch (error) {
      if (alive.current && request === requests.current && session.current === current) {
        setPhotosError(error instanceof Error ? error.message : '封面图片加载失败');
      }
    } finally {
      if (alive.current && request === requests.current && session.current === current) setPhotosLoading(false);
    }
  }, []);

  function open(album: EditableAlbum, knownPhotos?: PhotoDto[]) {
    if (savingRef.current) return;
    ++requests.current;
    const current = {
      albumId: album.id,
      metadata: { name: album.name, description: album.description ?? '' },
      coverPhotoId: album.cover_photo_id ?? null,
    };
    session.current = current;
    setName(current.metadata.name);
    setDescription(current.metadata.description);
    setCoverPhotoId(current.coverPhotoId);
    setError('');
    setPhotosError('');
    setPhotos(knownPhotos ? [...knownPhotos].sort((a, b) => a.sort_order - b.sort_order || a.id - b.id) : []);
    setPhotosLoading(!knownPhotos);
    setIsOpen(true);
    if (!knownPhotos) void loadPhotos(current);
  }

  function close() {
    if (savingRef.current) return;
    ++requests.current;
    session.current = null;
    setIsOpen(false);
  }

  function reloadPhotos() {
    if (!savingRef.current && session.current) void loadPhotos(session.current);
  }

  async function save() {
    const current = session.current;
    if (savingRef.current || !current) return;
    const metadata = { name: name.trim(), description: description.trim() };
    if (!metadata.name) {
      setError('请输入相册名称');
      return;
    }
    // 不接受加载失败或切换相册时留下的其他相册图片。
    if (
      coverPhotoId !== current.coverPhotoId &&
      coverPhotoId !== null &&
      !photos.some((photo) => photo.id === coverPhotoId && photo.album_id === current.albumId)
    ) {
      setError('请选择此相册中的封面图片');
      return;
    }
    savingRef.current = true;
    setSaving(true);
    setError('');
    let stage: 'metadata' | 'cover' | 'refresh' = 'metadata';
    const isCurrent = () => alive.current && session.current === current;
    try {
      if (metadata.name !== current.metadata.name || metadata.description !== current.metadata.description) {
        await adminApi.updateAlbum(current.albumId, metadata);
        current.metadata = metadata;
      }
      if (!isCurrent()) return;
      stage = 'cover';
      if (coverPhotoId !== null && coverPhotoId !== current.coverPhotoId) {
        await adminApi.setAlbumCover(current.albumId, coverPhotoId);
        current.coverPhotoId = coverPhotoId;
      }
      if (!isCurrent()) return;
      stage = 'refresh';
      await onSaved();
      if (isCurrent()) {
        session.current = null;
        ++requests.current;
        setIsOpen(false);
      }
    } catch (error) {
      if (isCurrent()) {
        const message = error instanceof Error ? error.message : '请重试';
        setError(
          stage === 'cover'
            ? `封面保存失败：${message}`
            : stage === 'refresh'
              ? `信息已保存，列表刷新失败：${message}`
              : message,
        );
      }
    } finally {
      savingRef.current = false;
      if (alive.current) setSaving(false);
    }
  }

  return {
    isOpen,
    open,
    close,
    save,
    saving,
    error,
    name,
    setName,
    description,
    setDescription,
    coverPhotoId,
    setCoverPhotoId,
    photos,
    photosLoading,
    photosError,
    reloadPhotos,
  };
}
