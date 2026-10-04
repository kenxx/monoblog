/**
 * Markdown 编辑器：<textarea> + 实时预览。
 * - Tab 缩进（选中多行时整块缩进，Shift+Tab 反缩进）；
 * - 图片粘贴 / 拖拽即上传（sign → PUT 直传 S3 → complete 登记 → 插入 Markdown 图片链接）；
 * - 预览复用公开站同一条渲染管线 src/lib/markdown.ts（只读引用，保证与前台一致）；
 * - 字数统计与预计阅读时长。
 */
import { useEffect, useRef, useState } from 'react';
import type { ClipboardEvent, DragEvent, KeyboardEvent } from 'react';
import { renderMarkdown } from '../../lib/markdown';
import { uploadPostImage } from '../lib/upload';

interface Props {
  value: string;
  onChange: (v: string) => void;
  disabled?: boolean;
}

export function MarkdownEditor({ value, onChange, disabled }: Props) {
  const taRef = useRef<HTMLTextAreaElement>(null);
  const [html, setHtml] = useState('');
  const [previewError, setPreviewError] = useState('');
  const [uploading, setUploading] = useState(0);
  const [uploadError, setUploadError] = useState('');
  const [dragOver, setDragOver] = useState(false);

  /* 实时预览：防抖 400ms，渲染管线与公开站构建期完全一致 */
  useEffect(() => {
    let cancelled = false;
    const timer = setTimeout(() => {
      renderMarkdown(value)
        .then((h) => {
          if (!cancelled) {
            setHtml(h);
            setPreviewError('');
          }
        })
        .catch(() => {
          if (!cancelled) setPreviewError('预览渲染失败');
        });
    }, 400);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [value]);

  function insertAtCursor(text: string) {
    const ta = taRef.current;
    if (!ta) {
      onChange(`${value}${text}`);
      return;
    }
    const start = ta.selectionStart ?? value.length;
    const end = ta.selectionEnd ?? value.length;
    const next = value.slice(0, start) + text + value.slice(end);
    onChange(next);
    const pos = start + text.length;
    requestAnimationFrame(() => {
      ta.focus();
      ta.setSelectionRange(pos, pos);
    });
  }

  /** Tab 缩进：无选区插两个空格；多行选区整块缩进；Shift+Tab 反缩进。 */
  function onKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key !== 'Tab') return;
    e.preventDefault();
    const ta = e.currentTarget;
    const start = ta.selectionStart;
    const end = ta.selectionEnd;
    const before = value.slice(0, start);
    const sel = value.slice(start, end);
    const after = value.slice(end);
    const INDENT = '  ';

    if (e.shiftKey) {
      // 反缩进：选区每行行首去掉最多两个空格
      const lines = sel.split('\n');
      const dedented = lines
        .map((l) => (l.startsWith(INDENT) ? l.slice(2) : l.startsWith(' ') ? l.slice(1) : l))
        .join('\n');
      const removed = sel.length - dedented.length;
      const next = before + dedented + after;
      onChange(next);
      requestAnimationFrame(() => {
        ta.focus();
        ta.setSelectionRange(start, Math.max(start, end - removed));
      });
      return;
    }

    if (sel.includes('\n')) {
      // 选区跨越多行：把光标所在行行首到选区末尾的整个区域逐行缩进
      const lineStart = value.lastIndexOf('\n', start - 1) + 1;
      const region = value.slice(lineStart, end);
      const regionIndented = region
        .split('\n')
        .map((l) => INDENT + l)
        .join('\n');
      onChange(value.slice(0, lineStart) + regionIndented + after);
      const added = regionIndented.length - region.length;
      requestAnimationFrame(() => {
        ta.focus();
        ta.setSelectionRange(lineStart, end + added);
      });
      return;
    }

    const next = before + INDENT + after;
    onChange(next);
    requestAnimationFrame(() => {
      ta.focus();
      ta.setSelectionRange(start + INDENT.length, start + INDENT.length);
    });
  }

  async function uploadFiles(files: FileList | File[]) {
    const images = Array.from(files).filter((f) => f.type.startsWith('image/'));
    if (images.length === 0) return;
    setUploadError('');
    setUploading((n) => n + images.length);
    try {
      for (const file of images) {
        const { url } = await uploadPostImage(file);
        const alt = file.name.replace(/\.[a-zA-Z0-9]+$/, '') || '图片';
        insertAtCursor(`\n![${alt}](${url})\n`);
      }
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : '图片上传失败');
    } finally {
      setUploading((n) => Math.max(0, n - images.length));
    }
  }

  function onPaste(e: ClipboardEvent<HTMLTextAreaElement>) {
    const files = e.clipboardData?.files;
    if (files && files.length > 0) {
      e.preventDefault();
      void uploadFiles(files);
    }
  }

  function onDrop(e: DragEvent<HTMLDivElement>) {
    e.preventDefault();
    setDragOver(false);
    const files = e.dataTransfer?.files;
    if (files && files.length > 0) void uploadFiles(files);
  }

  const chars = value.replace(/\s/g, '').length;
  const minutes = Math.max(1, Math.round(chars / 400));

  return (
    <div>
      <div className="mb-1 flex items-center justify-between text-xs text-neutral-500">
        <span>
          正文（Markdown）· 支持 Tab 缩进 · 图片可直接粘贴 / 拖入上传
        </span>
        <span>
          {chars} 字 · 预计阅读 {minutes} 分钟
        </span>
      </div>
      <div className="grid gap-3 lg:grid-cols-2">
        <div
          className={`relative rounded border bg-white ${dragOver ? 'border-neutral-900 ring-2 ring-neutral-200' : 'border-neutral-300'}`}
          onDragOver={(e) => {
            e.preventDefault();
            setDragOver(true);
          }}
          onDragLeave={() => setDragOver(false)}
          onDrop={onDrop}
        >
          <textarea
            ref={taRef}
            value={value}
            disabled={disabled}
            onChange={(e) => onChange(e.target.value)}
            onKeyDown={onKeyDown}
            onPaste={onPaste}
            spellCheck={false}
            placeholder="在这里写作…（Markdown）"
            className="h-[480px] w-full resize-y rounded bg-transparent p-3 font-mono text-sm leading-6 focus:outline-none disabled:opacity-60"
          />
          {dragOver && (
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center rounded bg-neutral-900/5 text-sm font-medium text-neutral-700">
              松开以上传图片
            </div>
          )}
        </div>
        <div className="overflow-y-auto rounded border border-neutral-200 bg-white p-4">
          <div className="mb-2 text-xs font-medium text-neutral-400">实时预览（与前台渲染管线一致）</div>
          {previewError ? (
            <p className="text-sm text-red-600">{previewError}</p>
          ) : (
            <div
              className="prose prose-neutral max-w-none text-sm"
              dangerouslySetInnerHTML={{ __html: html }}
            />
          )}
        </div>
      </div>
      <div className="mt-1 min-h-5 text-xs">
        {uploading > 0 && <span className="text-neutral-500">正在上传图片（{uploading}）…</span>}
        {uploadError && <span className="text-red-600">{uploadError}</span>}
      </div>
    </div>
  );
}
