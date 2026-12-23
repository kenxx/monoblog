import { useId, useState } from 'react';
import { IconChevronDown, IconFileInfo, IconRefresh } from '@tabler/icons-react';
import { writeMetadata } from '../../lib/markdown-metadata';
import { ArticleCover } from './ArticleCover';
import { ArticleTags } from './ArticleTags';
import { ErrorText, Field, IconButton, Input, InputButtonGroup, Select, Textarea } from './ui';
import type { CategoryDto, TagDto } from '../api/client';
import type { AiAction } from '../api/ai';
import type { MarkdownMetadata } from '../../lib/markdown-metadata';
import { categoryForMetadata, type ArticleForm, type FormUpdate } from '../lib/article-form';
import { ArticleAiAction } from './ai/ArticleAiTools';
interface Props {
  form: ArticleForm;
  updateForm: (update: FormUpdate) => void;
  categories: CategoryDto[];
  allTags: TagDto[];
  addTag: (tag: TagDto) => void;
  savedId: number | null;
  slugLocked: boolean;
  slugLoading: boolean;
  slugError: string;
  regenerateSlug: () => void;
  normalizeSlug: () => Promise<void>;
  metadata: MarkdownMetadata | undefined;
  metadataError: string;
  disabled: boolean;
  onCoverUploading: (value: boolean) => void;
  onTagCreating: (value: boolean) => void;
  onPickCover: () => void;
  onAiAction?: (action: AiAction) => void;
}

function aiAction(props: Pick<Props, 'onAiAction' | 'disabled' | 'metadataError'>, action: AiAction) {
  return (
    props.onAiAction && (
      <ArticleAiAction
        action={action}
        onAction={props.onAiAction}
        disabled={props.disabled || Boolean(props.metadataError)}
      />
    )
  );
}

function TitleFields(
  props: Pick<
    Props,
    | 'form'
    | 'updateForm'
    | 'slugLocked'
    | 'slugLoading'
    | 'slugError'
    | 'regenerateSlug'
    | 'normalizeSlug'
    | 'disabled'
    | 'onAiAction'
    | 'metadataError'
  >,
) {
  const { disabled } = props;
  const titleId = useId();
  const slugId = useId();
  const summaryId = useId();
  return (
    <>
      <Field label="标题" htmlFor={titleId}>
        <InputButtonGroup>
          <Input
            id={titleId}
            value={props.form.title}
            placeholder="文章标题"
            disabled={disabled}
            onChange={(event) => props.updateForm({ title: event.target.value })}
          />
          {aiAction(props, 'title')}
        </InputButtonGroup>
      </Field>
      <Field label={props.slugLocked ? 'slug（发布后固定）' : 'slug（中文自动转拼音）'} htmlFor={slugId}>
        <InputButtonGroup>
          <Input
            id={slugId}
            value={props.form.slug}
            readOnly={props.slugLocked}
            disabled={disabled}
            placeholder="my-first-post"
            className="font-mono"
            onChange={(event) => props.updateForm({ slug: event.target.value })}
            onBlur={() => void props.normalizeSlug()}
          />
          {!props.slugLocked && (
            <IconButton
              label="自动生成"
              icon={<IconRefresh size={16} />}
              disabled={disabled}
              onClick={props.regenerateSlug}
            />
          )}
          {!props.slugLocked && aiAction(props, 'slug')}
        </InputButtonGroup>
        {props.slugLoading && (
          <p role="status" className="mt-1 text-xs text-neutral-500">
            正在生成拼音…
          </p>
        )}
        <ErrorText message={props.slugError} />
      </Field>
      <Field label="摘要" htmlFor={summaryId} className="sm:col-span-2">
        <div className="relative">
          <Textarea
            id={summaryId}
            value={props.form.summary}
            rows={3}
            disabled={disabled}
            placeholder="文章摘要，支持多行"
            className={props.onAiAction ? 'pr-11' : ''}
            onChange={(event) => props.updateForm({ summary: event.target.value })}
          />
          {props.onAiAction && <div className="absolute right-1.5 top-1.5">{aiAction(props, 'summary')}</div>}
        </div>
      </Field>
    </>
  );
}

/** 与侧栏使用同一个表单状态；源码中的 metadata 是这些控件的序列化形式。 */
export function ArticleMetadataPanel(props: Props) {
  const { disabled } = props;
  const [open, setOpen] = useState(props.savedId == null);
  const categoryId = useId();
  const tagId = useId();
  const tagHintId = useId();
  const metadata = props.metadata;
  function patchMetadata(patch: Record<string, unknown>) {
    props.updateForm((current) => ({ content: writeMetadata(current.content, patch) }));
  }
  return (
    <details
      open={open}
      onToggle={(event) => setOpen(event.currentTarget.open)}
      data-article-metadata=""
      className="min-w-0"
    >
      <summary className="flex cursor-pointer list-none items-center gap-2 py-3 text-sm font-medium">
        <IconFileInfo size={18} aria-hidden="true" />
        文章信息
        <span className="min-w-0 flex-1 truncate font-normal text-neutral-500">
          {props.form.title || '标题、摘要、封面、分类和标签'}
        </span>
        <IconChevronDown size={16} className={open ? 'rotate-180' : ''} aria-hidden="true" />
      </summary>
      <fieldset disabled={disabled || Boolean(props.metadataError)} className="min-w-0 space-y-4 pb-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <TitleFields {...props} disabled={disabled || Boolean(props.metadataError)} />
        </div>
        {!props.form.isPage && (
          <ArticleCover
            value={props.form.coverUrl}
            onChange={(coverUrl) => props.updateForm({ coverUrl })}
            onUploadingChange={props.onCoverUploading}
            disabled={disabled || Boolean(props.metadataError)}
            onPickFromAlbum={props.onPickCover}
          />
        )}
        <div className="grid gap-4 sm:grid-cols-2">
          <Field
            label="分类名称或 #slug"
            htmlFor={categoryId}
            hint="输入新名称会在保存时创建；#slug 用于选择已有分类。"
          >
            <InputButtonGroup>
              <Input
                id={categoryId}
                value={
                  metadata?.category ??
                  (props.categories.find((item) => String(item.id) === props.form.categoryId)?.name || '')
                }
                placeholder="例如：随笔 或 #notes"
                onChange={(event) => patchMetadata({ category: event.target.value })}
              />
              {aiAction(props, 'category')}
            </InputButtonGroup>
          </Field>
          <Field label="标签（逗号分隔）" htmlFor={tagId}>
            <InputButtonGroup>
              <Input
                id={tagId}
                aria-describedby={tagHintId}
                value={(
                  metadata?.tags ??
                  props.allTags.filter((tag) => props.form.tagIds.includes(tag.id)).map((tag) => tag.name)
                ).join(', ')}
                placeholder="tag-1, tag-2"
                onChange={(event) => patchMetadata({ tags: event.target.value })}
              />
              {aiAction(props, 'tags')}
            </InputButtonGroup>
            <p id={tagHintId} className="mt-1 text-xs text-neutral-500">
              未创建的标签会随文章一起保存。
            </p>
          </Field>
        </div>
      </fieldset>
    </details>
  );
}

export function ArticleMetadataSidebar(props: Props) {
  const { disabled } = props;
  const metadata = props.metadata;
  const categoryId = useId();
  const pendingTags = metadata?.tags?.filter((name) => !props.allTags.some((tag) => tag.name === name)) ?? [];
  const pendingCategory =
    metadata?.category && !categoryForMetadata(metadata.category, props.categories) ? metadata.category : '';
  return (
    <div className="space-y-4">
      <TitleFields {...props} disabled={disabled} />
      {!props.form.isPage && (
        <ArticleCover
          value={props.form.coverUrl}
          onChange={(coverUrl) => props.updateForm({ coverUrl })}
          onUploadingChange={props.onCoverUploading}
          disabled={disabled}
          onPickFromAlbum={props.onPickCover}
        />
      )}
      <Field label="分类" htmlFor={categoryId}>
        <InputButtonGroup>
          <Select
            id={categoryId}
            value={props.form.categoryId}
            disabled={disabled}
            onChange={(event) => props.updateForm({ categoryId: event.target.value })}
          >
            <option value="">未分类</option>
            {props.categories.map((category) => (
              <option key={category.id} value={category.id}>
                {category.name}
              </option>
            ))}
          </Select>
          {aiAction(props, 'category')}
        </InputButtonGroup>
      </Field>
      {pendingCategory && (
        <p className="text-xs text-amber-700">
          {pendingCategory.startsWith('#') ? '未找到分类：' : '保存时创建分类：'}
          {pendingCategory}
        </p>
      )}
      <ArticleTags
        tags={props.allTags}
        selectedIds={props.form.tagIds}
        onCreated={props.addTag}
        onBusyChange={props.onTagCreating}
        disabled={disabled}
        trailingAction={aiAction(props, 'tags')}
        onToggle={(tagId) =>
          props.updateForm((current) => ({
            tagIds: current.tagIds.includes(tagId)
              ? current.tagIds.filter((id) => id !== tagId)
              : [...current.tagIds, tagId],
          }))
        }
      />
      {pendingTags.length > 0 && <p className="text-xs text-amber-700">保存时创建标签：{pendingTags.join('、')}</p>}
    </div>
  );
}
