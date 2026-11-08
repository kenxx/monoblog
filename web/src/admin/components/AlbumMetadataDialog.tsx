import type { ReactNode } from 'react';
import { CreationDialog } from './CreationDialog';
import { Field, Input, Textarea } from './ui';

export interface AlbumMetadataDialogProps {
  open: boolean;
  title?: string;
  name: string;
  description: string;
  busy: boolean;
  error?: string;
  submitLabel?: string;
  children?: ReactNode;
  onClose: () => void;
  onSubmit: () => void;
  onNameChange: (value: string) => void;
  onDescriptionChange: (value: string) => void;
}

/** 普通相册和文章相册共用名称/描述表单；状态与保存由调用页维护。 */
export function AlbumMetadataDialog({
  open,
  title = '编辑相册信息',
  name,
  description,
  busy,
  error,
  submitLabel = '保存信息',
  children,
  onClose,
  onSubmit,
  onNameChange,
  onDescriptionChange,
}: AlbumMetadataDialogProps) {
  return (
    <CreationDialog
      title={title}
      open={open}
      busy={busy}
      error={error}
      onClose={onClose}
      onSubmit={onSubmit}
      submitLabel={submitLabel}
    >
      <Field label="相册名称">
        <Input
          value={name}
          onChange={(event) => onNameChange(event.target.value)}
          placeholder="如：2026 旅行"
          required
        />
      </Field>
      <Field label="相册描述（可选）">
        <Textarea
          value={description}
          onChange={(event) => onDescriptionChange(event.target.value)}
          placeholder="介绍这个相册的内容…"
          rows={3}
        />
      </Field>
      {children}
    </CreationDialog>
  );
}
