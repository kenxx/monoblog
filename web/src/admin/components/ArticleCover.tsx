import { useEffect, useRef, useState } from 'react';
import type { ClipboardEvent, DragEvent } from 'react';
import { IconPhoto, IconUpload, IconX } from '@tabler/icons-react';
import { uploadPostImage } from '../lib/upload';
import { Btn, ErrorText, Field, Input } from './ui';

/** 封面独立于 Markdown；复用文章图片上传，不重复存储已填入的图片地址。 */
export function ArticleCover({
  value,
  onChange,
  onUploadingChange,
  disabled,
  onPickFromAlbum,
}: {
  value: string;
  onChange: (value: string) => void;
  onUploadingChange: (uploading: boolean) => void;
  disabled: boolean;
  onPickFromAlbum?: () => void;
}) {
  const [uploading, setUploading] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [error, setError] = useState('');
  const fileInput = useRef<HTMLInputElement>(null);
  const busy = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  async function upload(file: File | undefined) {
    if (!file || disabled || busy.current) return;
    if (!file.type.startsWith('image/')) {
      setError('请选择图片文件');
      return;
    }
    busy.current = true;
    setUploading(true);
    setDragOver(false);
    onUploadingChange(true);
    setError('');
    try {
      const image = await uploadPostImage(file);
      if (mounted.current) onChange(image.url);
    } catch (error) {
      if (mounted.current) setError(error instanceof Error ? error.message : '封面上传失败');
    } finally {
      busy.current = false;
      if (mounted.current) {
        setUploading(false);
        onUploadingChange(false);
      }
    }
  }

  function drop(event: DragEvent<HTMLElement>) {
    setDragOver(false);
    if (event.dataTransfer.files.length === 0) return;
    event.preventDefault();
    if (!disabled && !busy.current) void upload(event.dataTransfer.files[0]);
  }

  function paste(event: ClipboardEvent<HTMLElement>) {
    const image = Array.from(event.clipboardData.files).find((file) => file.type.startsWith('image/'));
    if (!image) return;
    event.preventDefault();
    if (!disabled && !busy.current) void upload(image);
  }

  return (
    <section
      aria-label="文章封面"
      className="@container space-y-3 rounded-lg border border-neutral-200 bg-white p-4"
      onDragOver={(event) => {
        if (!event.dataTransfer.types.includes('Files')) return;
        event.preventDefault();
        if (!disabled && !busy.current) setDragOver(true);
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={drop}
      onPaste={paste}
    >
      <h2 className="text-base font-semibold">文章封面</h2>
      <div
        className={`grid gap-4 rounded-lg border border-dashed p-3 @md:grid-cols-[220px_1fr] ${
          dragOver && !disabled && !uploading ? 'border-sky-600 bg-sky-50' : 'border-neutral-300 bg-neutral-50'
        }`}
      >
        <div className="flex aspect-video items-center justify-center overflow-hidden rounded bg-neutral-100">
          {value ? (
            <img src={value} alt="文章封面预览" className="h-full max-h-48 w-full object-contain" />
          ) : (
            <p className="text-sm text-neutral-500">暂无封面</p>
          )}
        </div>
        <div className="flex flex-col justify-center gap-3">
          <p className="text-sm text-neutral-600">点击上传、拖入或粘贴图片。可随时更换或移除封面。</p>
          <div className="flex flex-wrap gap-2">
            <Btn
              type="button"
              variant="primary"
              icon={<IconUpload size={16} />}
              disabled={disabled || uploading}
              onClick={() => fileInput.current?.click()}
            >
              {value ? '更换封面' : '上传封面'}
            </Btn>
            {onPickFromAlbum && (
              <Btn icon={<IconPhoto size={16} />} disabled={disabled || uploading} onClick={onPickFromAlbum}>
                从相册选择
              </Btn>
            )}
            {value && (
              <Btn
                type="button"
                icon={<IconX size={16} />}
                disabled={disabled || uploading}
                onClick={() => {
                  setError('');
                  onChange('');
                }}
              >
                移除封面
              </Btn>
            )}
          </div>
          <Input
            ref={fileInput}
            type="file"
            accept="image/*"
            hidden
            aria-label="选择文章封面图片"
            disabled={disabled || uploading}
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = '';
              void upload(file);
            }}
          />
        </div>
      </div>
      <Field label="已有图片地址">
        <Input
          value={value}
          disabled={disabled || uploading}
          placeholder="图片地址，或在下方上传"
          onChange={(event) => {
            setError('');
            onChange(event.target.value);
          }}
        />
      </Field>
      {uploading && (
        <p role="status" className="text-sm text-neutral-500">
          正在上传封面…
        </p>
      )}
      <ErrorText message={error} />
      <p className="text-xs text-neutral-500">开启文章相册后，已发布的封面与正文图片会自动收录。</p>
    </section>
  );
}
