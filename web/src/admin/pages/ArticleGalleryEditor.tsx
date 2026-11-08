import { useEffect, useRef, useState } from 'react';
import { IconRefresh } from '@tabler/icons-react';
import { adminApi } from '../api/client';
import { AlbumMetadataDialog } from '../components/AlbumMetadataDialog';
import { Btn, Checkbox, ErrorText } from '../components/ui';
import type { GalleryMetadata } from './useArticleGallery';
import { useWebsitePublication } from '../lib/useWebsitePublication';

/** 设置保存和网站更新分别记录，更新失败的重试不重复保存。 */
export function ArticleGalleryEditor({
  open,
  metadata,
  onClose,
  onSaved,
  onPublicationPendingChange,
}: {
  open: boolean;
  metadata: GalleryMetadata;
  onClose: () => void;
  onSaved: (value: GalleryMetadata) => void;
  onPublicationPendingChange?: (pending: boolean) => void;
}) {
  const [name, setName] = useState(metadata.name);
  const [description, setDescription] = useState(metadata.description);
  const [enabled, setEnabled] = useState(metadata.enabled);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [error, setError] = useState('');
  const publication = useWebsitePublication(
    {
      progress: () => '相册信息已保存，正在更新网站…',
      success: () => '相册信息已保存，网站已更新',
      failure: () => '相册信息已保存，网站更新失败，请重试。',
    },
    '',
    onPublicationPendingChange,
  );
  const { error: publicationError, notice } = publication;
  const alive = useRef(true);
  const metadataRef = useRef(metadata);
  metadataRef.current = metadata;
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  useEffect(() => {
    if (open) {
      const current = metadataRef.current;
      setName(current.name);
      setDescription(current.description);
      setEnabled(current.enabled);
      setError('');
    }
    // 元信息只在打开时填入，刷新不覆盖正在编辑的输入。
  }, [open]);

  async function save() {
    if (busyRef.current) return;
    if (!name.trim()) {
      setError('请输入相册名称');
      return;
    }
    busyRef.current = true;
    setBusy(true);
    setError('');
    const next = { name: name.trim(), description: description.trim(), enabled };
    try {
      await adminApi.saveSettings({
        article_gallery_name: next.name,
        article_gallery_description: next.description,
        article_gallery_enabled: next.enabled ? '1' : '0',
      });
      if (alive.current) {
        onSaved(next);
        onClose();
      }
      await publication.publish('gallery');
    } catch (error) {
      if (alive.current) setError(error instanceof Error ? error.message : '保存失败');
    } finally {
      busyRef.current = false;
      if (alive.current) setBusy(false);
    }
  }
  async function retryPublication() {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    try {
      await publication.retry();
    } finally {
      busyRef.current = false;
      if (alive.current) setBusy(false);
    }
  }
  return (
    <>
      <AlbumMetadataDialog
        title="编辑文章相册"
        open={open}
        name={name}
        description={description}
        busy={busy}
        error={error}
        onNameChange={setName}
        onDescriptionChange={setDescription}
        onClose={() => {
          if (!busyRef.current) onClose();
        }}
        onSubmit={() => void save()}
        submitLabel="保存并更新网站"
      >
        <Checkbox checked={enabled} onChange={(event) => setEnabled(event.target.checked)}>
          在公开网站显示
        </Checkbox>
        <p className="text-xs text-neutral-500">默认隐藏。后台始终可查看，图片随已发布文章自动更新。</p>
      </AlbumMetadataDialog>
      {notice && (
        <p role="status" className="text-xs text-green-700">
          {notice}
        </p>
      )}
      <ErrorText message={publicationError} />
      {publicationError && (
        <Btn size="sm" icon={<IconRefresh size={16} />} disabled={busy} onClick={() => void retryPublication()}>
          重试网站更新
        </Btn>
      )}
    </>
  );
}
