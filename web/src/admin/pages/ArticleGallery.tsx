import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import {
  IconArrowLeft,
  IconChevronLeft,
  IconChevronRight,
  IconExternalLink,
  IconPencil,
  IconPhoto,
  IconRefresh,
} from '@tabler/icons-react';
import { Dialog } from '../components/Dialog';
import { Btn, EmptyState, ErrorText, buttonClassName } from '../components/ui';
import { List, ListItem } from '../components/List';
import { ThumbnailPreview } from '../components/ThumbnailPreview';
import {
  ManagementItemMeta,
  ManagementItemTitle,
  ManagementPage,
  ManagementRowActions,
  ManagementSearch,
} from '../components/ManagementPage';
import { ArticleGalleryEditor } from './ArticleGalleryEditor';
import { useArticleGallery } from './useArticleGallery';

export function ArticleGalleryCard({
  search = '',
  onMatchChange,
}: {
  search?: string;
  onMatchChange?: (match: boolean) => void;
}) {
  const gallery = useArticleGallery();
  const [editing, setEditing] = useState(false);
  const [publicationPending, setPublicationPending] = useState(false);
  const term = search.trim().toLocaleLowerCase();
  const matches =
    publicationPending ||
    !term ||
    `${gallery.metadata.name}\n${gallery.metadata.description}\narticle-images`.toLocaleLowerCase().includes(term);
  useEffect(() => {
    onMatchChange?.(matches);
  }, [matches, onMatchChange]);
  return (
    <ListItem hidden={!matches} className="flex flex-wrap items-center gap-3">
      {gallery.images[0] ? (
        <ThumbnailPreview src={gallery.images[0].url} alt={gallery.metadata.name}>
          <Link
            to="/albums/article-images"
            className="block shrink-0 rounded-md"
            aria-label={`打开相册：${gallery.metadata.name}`}
          >
            <img
              src={gallery.images[0].url}
              alt={gallery.metadata.name}
              loading="lazy"
              className="h-14 w-14 shrink-0 rounded-md bg-neutral-100 object-cover"
            />
          </Link>
        </ThumbnailPreview>
      ) : (
        <Link
          to="/albums/article-images"
          aria-label={`打开相册：${gallery.metadata.name}`}
          className="flex h-14 w-14 shrink-0 items-center justify-center rounded-md bg-neutral-100 text-neutral-400"
        >
          <IconPhoto size={20} aria-hidden="true" />
        </Link>
      )}
      <Link to="/albums/article-images" className="min-w-0 flex-1">
        <ManagementItemTitle className="truncate hover:underline">{gallery.metadata.name}</ManagementItemTitle>
        {gallery.metadata.description && (
          <ManagementItemMeta className="mt-0.5 line-clamp-2 break-words">
            {gallery.metadata.description}
          </ManagementItemMeta>
        )}
        <ManagementItemMeta className="mt-0.5">
          {gallery.loading ? '加载中…' : gallery.error ? '未加载' : `${gallery.images.length} 张`}
          {' · '}默认相册 · 自动收集 · {gallery.metadata.enabled ? '公开站显示' : '公开站隐藏'}
        </ManagementItemMeta>
      </Link>
      <ManagementRowActions className="w-full sm:w-auto">
        {gallery.error && (
          <Btn size="sm" icon={<IconRefresh size={16} />} onClick={() => void gallery.load()}>
            重试加载
          </Btn>
        )}
        <Btn size="sm" icon={<IconPencil size={16} />} disabled={!gallery.loaded} onClick={() => setEditing(true)}>
          编辑信息
        </Btn>
      </ManagementRowActions>
      {gallery.error && (
        <div className="w-full">
          <ErrorText message={gallery.error} />
        </div>
      )}
      <ArticleGalleryEditor
        open={editing}
        metadata={gallery.metadata}
        onClose={() => setEditing(false)}
        onSaved={gallery.setMetadata}
        onPublicationPendingChange={setPublicationPending}
      />
    </ListItem>
  );
}

export function ArticleGalleryPage() {
  const gallery = useArticleGallery();
  const [editing, setEditing] = useState(false);
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<number | null>(null);
  const term = query.trim().toLocaleLowerCase();
  const images = gallery.images.filter(
    (image) => !term || `${image.postTitle}\n${image.alt}`.toLocaleLowerCase().includes(term),
  );
  const image = selected === null ? null : images[selected];
  return (
    <ManagementPage
      title={gallery.metadata.name}
      count={gallery.images.length}
      description={gallery.metadata.description}
      actions={
        <>
          <Link to="/albums" className={buttonClassName()}>
            <IconArrowLeft size={16} aria-hidden="true" />
            返回相册
          </Link>
          <Btn icon={<IconPencil size={16} />} disabled={!gallery.loaded} onClick={() => setEditing(true)}>
            编辑信息
          </Btn>
        </>
      }
      filters={
        <>
          <span className="text-xs text-neutral-500">
            默认相册 · 自动收集已发布文章 · {gallery.metadata.enabled ? '公开站显示' : '公开站隐藏'}
          </span>
          <ManagementSearch
            label="搜索文章图片"
            value={query}
            onChange={(value) => {
              setQuery(value);
              setSelected(null);
            }}
            placeholder="搜索文章标题或图片说明"
          />
        </>
      }
    >
      <ErrorText message={gallery.error} />
      {gallery.error && (
        <Btn icon={<IconRefresh size={16} />} onClick={() => void gallery.load()}>
          重试加载
        </Btn>
      )}
      <ArticleGalleryEditor
        open={editing}
        metadata={gallery.metadata}
        onClose={() => setEditing(false)}
        onSaved={gallery.setMetadata}
      />
      {gallery.loading ? (
        <p role="status" className="py-8 text-center text-sm text-neutral-500">
          正在收集文章图片…
        </p>
      ) : gallery.error ? null : images.length === 0 ? (
        <EmptyState
          text={
            gallery.images.length === 0
              ? '已发布的文章里还没有图片，发布带封面或正文图片的文章后会自动出现。'
              : '没有找到匹配的图片'
          }
        />
      ) : (
        <List aria-label="文章图片列表">
          {images.map((image, index) => (
            <ListItem key={`${image.postId}/${image.url}`} className="flex items-center gap-3">
              <ThumbnailPreview src={image.url} alt={image.alt || image.postTitle}>
                <Btn
                  variant="ghost"
                  aria-label={`查看大图：${image.alt || image.postTitle}`}
                  onClick={() => setSelected(index)}
                  className="h-16 w-16 overflow-hidden rounded-lg bg-neutral-100 p-0 cursor-zoom-in"
                >
                  <img
                    src={image.url}
                    alt={image.alt || image.postTitle}
                    loading="lazy"
                    className="h-full w-full object-cover"
                  />
                </Btn>
              </ThumbnailPreview>
              <div className="min-w-0 flex-1">
                <ManagementItemTitle>
                  <Link to={`/articles/${image.postId}`} className="hover:underline">
                    {image.postTitle}
                  </Link>
                </ManagementItemTitle>
                <ManagementItemMeta className="truncate">{image.alt || '正文图片'}</ManagementItemMeta>
                {image.publishedAt && Number.isFinite(Date.parse(image.publishedAt)) && (
                  <ManagementItemMeta>
                    文章发布时间 ·{' '}
                    <time dateTime={image.publishedAt}>{new Date(image.publishedAt).toLocaleString('zh-CN')}</time>
                  </ManagementItemMeta>
                )}
              </div>
            </ListItem>
          ))}
        </List>
      )}
      {image && (
        <Dialog title={image.alt || image.postTitle} onClose={() => setSelected(null)}>
          <img
            src={image.url}
            alt={image.alt || image.postTitle}
            className="max-h-[60dvh] w-full rounded-lg bg-neutral-100 object-contain"
          />
          <p className="mt-3 text-sm text-neutral-600">来自文章：{image.postTitle}</p>
          <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
            <div className="flex gap-2">
              <Btn
                icon={<IconChevronLeft size={16} />}
                disabled={selected === 0}
                onClick={() => setSelected((selected ?? 0) - 1)}
              >
                上一张
              </Btn>
              <Btn
                icon={<IconChevronRight size={16} />}
                disabled={selected === images.length - 1}
                onClick={() => setSelected((selected ?? 0) + 1)}
              >
                下一张
              </Btn>
            </div>
            <a
              href={`/posts/${encodeURIComponent(image.postSlug)}/`}
              target="_blank"
              rel="noopener"
              className={buttonClassName('primary')}
            >
              阅读原文
              <IconExternalLink size={16} aria-hidden="true" />
            </a>
          </div>
        </Dialog>
      )}
    </ManagementPage>
  );
}
