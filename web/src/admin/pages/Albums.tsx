import { useState } from 'react';
import { Link } from 'react-router';
import { IconPencil, IconPhoto, IconPlus, IconTrash } from '@tabler/icons-react';
import { adminApi } from '../api/client';
import type { AlbumDto } from '../api/client';
import { Btn, EmptyState, ErrorText, List, ListItem } from '../components/ui';
import {
  ManagementItemMeta,
  ManagementItemTitle,
  ManagementPage,
  ManagementRowActions,
  ManagementSearch,
} from '../components/ManagementPage';
import { AlbumMetadataDialog } from '../components/AlbumMetadataDialog';
import { AlbumCoverPicker } from '../components/AlbumCoverPicker';
import { ThumbnailPreview } from '../components/ThumbnailPreview';
import { ArticleGalleryCard } from './ArticleGallery';
import { useAlbumMetadataEditor } from './useAlbumMetadataEditor';
import { useCollection } from '../lib/useCollection';

export function AlbumsPage() {
  const collection = useCollection<AlbumDto>(async () => (await adminApi.listAlbums()).albums);
  const { items: albums, error, load, mutate, isBusy, isActive } = collection;
  const [creationOpen, setCreationOpen] = useState(false);
  const [creationError, setCreationError] = useState('');
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [query, setQuery] = useState('');
  const [articleMatch, setArticleMatch] = useState(true);
  const editor = useAlbumMetadataEditor({
    onSaved: async () => {
      if ((await load()) === false) throw new Error('请重试加载相册');
    },
  });
  const busy = collection.busy || editor.saving;

  async function create() {
    if (isBusy() || editor.saving) return;
    if (!name.trim()) {
      setCreationError('请输入相册名称');
      return;
    }
    setCreationError('');
    const success = await mutate(async () => {
      await adminApi.createAlbum({ name: name.trim(), description: description.trim() });
      await load();
    }, setCreationError);
    if (success && isActive()) {
      setName('');
      setDescription('');
      setCreationOpen(false);
    }
  }

  async function remove(id: number, n: string) {
    if (isBusy() || editor.saving) return;
    if (!window.confirm(`删除相册「${n}」？其中的照片记录会一并删除（已上传的文件不受影响）。`)) return;
    await mutate(async () => {
      await adminApi.deleteAlbum(id);
      await load();
    });
  }

  const term = query.trim().toLocaleLowerCase();
  const visibleAlbums = albums.filter(
    (album) => !term || `${album.name}\n${album.slug}\n${album.description ?? ''}`.toLocaleLowerCase().includes(term),
  );

  return (
    <ManagementPage
      title="相册"
      count={albums.length + 1}
      description="整理照片与管理相册。"
      actions={
        <Btn
          variant="primary"
          icon={<IconPlus size={16} />}
          disabled={busy}
          onClick={() => {
            setCreationError('');
            setCreationOpen(true);
          }}
        >
          新建相册
        </Btn>
      }
      filters={
        <ManagementSearch
          label="搜索相册"
          value={query}
          onChange={setQuery}
          disabled={busy}
          placeholder="搜索名称、描述或链接"
        />
      }
    >
      <ErrorText message={error} />
      <AlbumMetadataDialog
        title="新建相册"
        open={creationOpen}
        onClose={() => {
          if (!isBusy()) setCreationOpen(false);
        }}
        busy={collection.busy}
        onSubmit={() => void create()}
        submitLabel="创建相册"
        error={creationError}
        name={name}
        description={description}
        onNameChange={setName}
        onDescriptionChange={setDescription}
      />
      <AlbumMetadataDialog
        open={editor.isOpen}
        name={editor.name}
        description={editor.description}
        busy={editor.saving}
        error={editor.error}
        onClose={editor.close}
        onSubmit={() => void editor.save()}
        onNameChange={editor.setName}
        onDescriptionChange={editor.setDescription}
      >
        <AlbumCoverPicker
          photos={editor.photos}
          value={editor.coverPhotoId}
          onChange={editor.setCoverPhotoId}
          loading={editor.photosLoading}
          error={editor.photosError}
          onRetry={editor.reloadPhotos}
          disabled={editor.saving}
        />
      </AlbumMetadataDialog>

      <List>
        <ArticleGalleryCard search={query} onMatchChange={setArticleMatch} />
        {visibleAlbums.map((a) => (
          <ListItem key={a.id} className="flex flex-wrap items-center gap-3">
            {a.cover_url ? (
              <ThumbnailPreview src={a.cover_url} alt={a.name}>
                <Link to={`/albums/${a.id}`} className="block shrink-0 rounded-md" aria-label={`打开相册：${a.name}`}>
                  <img
                    src={a.cover_url}
                    alt={a.name}
                    loading="lazy"
                    className="h-14 w-14 shrink-0 rounded-md bg-neutral-100 object-cover"
                  />
                </Link>
              </ThumbnailPreview>
            ) : (
              <Link
                to={`/albums/${a.id}`}
                aria-label={`打开相册：${a.name}`}
                className="flex h-14 w-14 shrink-0 items-center justify-center rounded-md bg-neutral-100 text-neutral-400"
              >
                <IconPhoto size={20} aria-hidden="true" />
              </Link>
            )}
            <Link to={`/albums/${a.id}`} className="min-w-0 flex-1">
              <ManagementItemTitle className="truncate hover:underline">{a.name}</ManagementItemTitle>
              {a.description && (
                <ManagementItemMeta className="mt-0.5 line-clamp-2 break-words">{a.description}</ManagementItemMeta>
              )}
              <ManagementItemMeta className="mt-0.5">{a.photo_count} 张</ManagementItemMeta>
            </Link>
            <ManagementRowActions className="w-full sm:w-auto">
              <Btn size="sm" disabled={busy} icon={<IconPencil size={16} />} onClick={() => editor.open(a)}>
                编辑信息
              </Btn>
              <Btn
                size="sm"
                variant="danger"
                icon={<IconTrash size={16} />}
                disabled={busy}
                onClick={() => void remove(a.id, a.name)}
              >
                删除
              </Btn>
            </ManagementRowActions>
          </ListItem>
        ))}
      </List>
      {!articleMatch && visibleAlbums.length === 0 && <EmptyState text="没有找到匹配的相册" />}
    </ManagementPage>
  );
}
