/** 写作台装配；编辑器与文章信息共享状态，网站发布仍由独立流程管理。 */
import { Link, useParams } from 'react-router';
import { useId, useState } from 'react';
import { IconArrowLeft, IconCloudUpload, IconDeviceFloppy, IconSettings, IconTrash } from '@tabler/icons-react';
import { ArticleRecoveryPanel } from '../components/ArticleRecoveryPanel';
import { AlbumImagePicker } from '../components/AlbumImagePicker';
import { ArticleMetadataPanel, ArticleMetadataSidebar } from '../components/ArticleMetadata';
import { MathDialog } from '../components/MathDialog';
import type { MathRequest } from '../components/MathDialog';
import { MarkdownEditor } from '../components/MarkdownEditor';
import { Dialog } from '../components/Dialog';
import { ArticleAiChat } from '../components/ai/ArticleAiChat';
import { ArticleAiAction, ArticleAiTools } from '../components/ai/ArticleAiTools';
import { Btn, Checkbox, ErrorText, Field, Input, buttonClassName } from '../components/ui';
import { useArticleEditor } from './useArticleEditor';
import { useArticleAi } from '../lib/useArticleAi';

export function ArticleEditPage() {
  const { id } = useParams();
  return <ArticleEditor key={id ?? 'new'} id={id} />;
}

function ArticleEditor({ id }: { id: string | undefined }) {
  const editor = useArticleEditor(id);
  const { form, updateForm } = editor;
  const [coverUploading, setCoverUploading] = useState(false);
  const [tagCreating, setTagCreating] = useState(false);
  const [bodyUploading, setBodyUploading] = useState(false);
  const [pickCover, setPickCover] = useState(false);
  const [mathRequest, setMathRequest] = useState<MathRequest | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const settingsId = useId();
  const busy = editor.saving || coverUploading || tagCreating || bodyUploading;
  const aiProps = {
    form,
    updateForm,
    categories: editor.categories,
    allTags: editor.allTags,
    disabled: busy || editor.deleted || Boolean(editor.metadataError),
    slugLocked: editor.slugLocked,
  };
  const ai = useArticleAi(aiProps);
  const metadataProps = {
    form,
    updateForm,
    categories: editor.categories,
    allTags: editor.allTags,
    addTag: editor.addTag,
    savedId: editor.savedId,
    slugLocked: editor.slugLocked,
    slugLoading: editor.slugLoading,
    slugError: editor.slugError,
    regenerateSlug: editor.regenerateSlug,
    normalizeSlug: editor.normalizeSlug,
    metadata: editor.metadata,
    metadataError: editor.metadataError,
    disabled: busy || editor.deleted,
    onCoverUploading: setCoverUploading,
    onTagCreating: setTagCreating,
    onPickCover: () => setPickCover(true),
    onAiAction: ai.open,
  };

  if (editor.loading) return <p className="py-10 text-center text-sm text-neutral-500">加载中…</p>;
  if (editor.error) return <ErrorText message={editor.error} />;
  return (
    <div className="admin-article-editor">
      <div className="sticky top-0 z-10 -mx-4 bg-neutral-50/95 px-4 py-3 backdrop-blur">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-2">
            <Link to="/articles" className={buttonClassName('ghost', 'sm')}>
              <IconArrowLeft size={16} aria-hidden="true" />
              文章
            </Link>
            <span className="truncate text-sm font-medium">
              {editor.savedId == null ? '新建文章' : form.title || '编辑文章'}
            </span>
            {editor.dirty && <span className="shrink-0 text-xs text-amber-700">● 未保存</span>}
            <span className="shrink-0 rounded-md bg-neutral-100 px-2 py-1 text-xs text-neutral-600">
              {editor.deleted ? '内容已删除' : editor.status === 'published' ? '已标记发布' : '草稿'}
            </span>
          </div>
          <div className="flex shrink-0 gap-2">
            {editor.savedId != null && !editor.deleted && (
              <Btn variant="danger" icon={<IconTrash size={17} />} onClick={() => void editor.remove()} disabled={busy}>
                删除
              </Btn>
            )}
            <Btn
              icon={<IconDeviceFloppy size={17} />}
              onClick={() => void editor.saveDraft()}
              disabled={busy || editor.deleted}
            >
              {editor.saving ? '保存中…' : editor.status === 'published' ? '保存并撤回为草稿' : '保存草稿'}
            </Btn>
            <Btn
              variant="primary"
              icon={<IconCloudUpload size={17} />}
              onClick={() => void editor.publish()}
              disabled={busy || editor.deleted}
            >
              {editor.saving ? '发布中…' : '发布'}
            </Btn>
          </div>
        </div>
      </div>
      <div className="space-y-3 pt-4 pb-20">
        <ArticleRecoveryPanel
          {...editor.recovery}
          base={editor.baseVersion}
          dirty={editor.dirty}
          disabled={busy || editor.deleted}
        />
        <ErrorText message={editor.saveError} />
        <ErrorText message={editor.publishError} />
        <ErrorText message={editor.metadataError} />
        {editor.notice && (
          <p role="status" className="text-sm text-green-700">
            {editor.notice}
          </p>
        )}
        {editor.pendingPublication && !editor.saving && (
          <Btn variant="primary" disabled={busy} onClick={() => void editor.retryWebsite()}>
            重试网站发布
          </Btn>
        )}
        <MarkdownEditor
          value={form.content}
          onChange={(content) => updateForm({ content })}
          disabled={editor.saving || editor.deleted || coverUploading || tagCreating}
          onUploadingChange={setBodyUploading}
          onRequestMath={setMathRequest}
          metadataEditor={<ArticleMetadataPanel {...metadataProps} />}
          headerAction={<ArticleAiAction action="polish" disabled={aiProps.disabled} onAction={ai.open} />}
        />
      </div>
      <ArticleAiChat {...aiProps} />
      <ArticleAiTools ai={ai} disabled={aiProps.disabled} />
      <Btn
        variant="primary"
        icon={<IconSettings size={20} />}
        aria-label="打开文章设置"
        aria-haspopup="dialog"
        aria-expanded={settingsOpen}
        aria-controls={settingsId}
        className="fixed bottom-6 right-6 z-30 rounded-full px-4 shadow-lg"
        onClick={() => setSettingsOpen(true)}
      >
        文章设置
      </Btn>
      <Dialog
        id={settingsId}
        title="文章设置"
        open={settingsOpen}
        placement="right"
        onClose={() => setSettingsOpen(false)}
      >
        <aside aria-label="文章设置" className="space-y-4">
          <ArticleMetadataSidebar {...metadataProps} />
          <Checkbox
            checked={form.commentsEnabled}
            disabled={busy || editor.deleted}
            onChange={(event) => updateForm({ commentsEnabled: event.target.checked })}
          >
            允许评论（需站点评论总开关也开启）
          </Checkbox>
          <Checkbox
            checked={form.isPage}
            disabled={busy || editor.deleted}
            onChange={(event) => updateForm({ isPage: event.target.checked })}
          >
            设为导航页（挂到站点导航）
          </Checkbox>
          {form.isPage && (
            <Field label="导航排序值（越小越靠前）">
              <Input
                type="number"
                min={0}
                step={1}
                value={form.navOrder}
                disabled={busy || editor.deleted}
                onChange={(event) => updateForm({ navOrder: Number(event.target.value) || 0 })}
              />
            </Field>
          )}
        </aside>
      </Dialog>
      {pickCover && (
        <AlbumImagePicker
          onClose={() => setPickCover(false)}
          onSelect={(coverUrl) => {
            if (!busy && !editor.deleted) updateForm({ coverUrl });
          }}
        />
      )}
      {mathRequest && <MathDialog request={mathRequest} onClose={() => setMathRequest(null)} />}
    </div>
  );
}
