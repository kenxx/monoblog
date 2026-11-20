/** Own Markdown document/transaction editor. Source remains the persisted format. */
import { useEffect, useRef, useState } from 'react';
import type { ClipboardEvent, DragEvent, KeyboardEvent, ReactNode } from 'react';
import { IconEye, IconCode, IconColumns } from '@tabler/icons-react';
import { renderMarkdown } from '../../lib/markdown';
import { readMetadata } from '../../lib/markdown-metadata';
import { uploadPostImage } from '../lib/upload';
import { Toolbar } from './editor/Toolbar';
import type { InputActions } from './editor/Toolbar';
import { useVisualEditor } from './editor/useVisualEditor';
import type { MathRequest } from './editor/nodeviews';
import type { EditorAction } from './editor/commands';
import { indentSource, markdownImage, sourceAction } from './editor/source';
import { Button, Textarea } from './ui';
import { SourceHistory } from './editor/source-history';
import type { SourceSnapshot } from './editor/source-history';
import { SourceRequests } from './editor/source-requests';
import type { ImageUploadTarget } from './editor/upload-target';
import 'prosemirror-view/style/prosemirror.css';
import './editor/editor.css';

export interface MarkdownEditorProps {
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
  metadataEditor?: ReactNode;
  headerAction?: ReactNode;
  onUploadingChange?: (pending: boolean) => void;
  onRequestMath?: (request: MathRequest) => void;
}

type Mode = 'visual' | 'source' | 'split';

export function MarkdownEditor(props: MarkdownEditorProps) {
  const { value, disabled, metadataEditor } = props;
  const latest = useRef(props);
  latest.current = props;
  const valueRef = useRef(value);
  const sourceHistory = useRef(new SourceHistory());
  const beforeInput = useRef<SourceSnapshot | null>(null);
  const [, refreshHistory] = useState(0);
  const sourceRequests = useRef(new SourceRequests());
  const uploadTargets = useRef(new Set<ImageUploadTarget>());
  if (valueRef.current !== value) {
    sourceHistory.current.external(valueRef.current, value);
    const previous = readMetadata(valueRef.current);
    const next = readMetadata(value);
    if (!previous.error && !next.error && previous.body === next.body)
      sourceRequests.current.map(valueRef.current, value);
    else sourceRequests.current.cancel();
  }
  valueRef.current = value;
  const taRef = useRef<HTMLTextAreaElement>(null);
  const mounted = useRef(true);
  const [mode, setMode] = useState<Mode>('visual');
  const [splitPane, setSplitPane] = useState<'source' | 'preview'>('source');
  const modeRef = useRef(mode);
  modeRef.current = mode;
  const [html, setHtml] = useState('');
  const [previewError, setPreviewError] = useState('');
  const [uploading, setUploading] = useState(0);
  const [uploadError, setUploadError] = useState('');
  const [dragOver, setDragOver] = useState(false);
  const metadata = readMetadata(value);

  function snapshot(): SourceSnapshot {
    const length = valueRef.current.length;
    return {
      value: valueRef.current,
      start: Math.min(length, taRef.current?.selectionStart ?? length),
      end: Math.min(length, taRef.current?.selectionEnd ?? length),
    };
  }

  function emit(next: string, selection?: { start: number; end: number }, typing = false, record = true) {
    if (!mounted.current || latest.current.disabled) return;
    if (record) {
      if (modeRef.current === 'visual') sourceHistory.current.clear();
      else {
        const previous = typing && beforeInput.current?.value === valueRef.current ? beforeInput.current : snapshot();
        sourceHistory.current.record(
          previous,
          { value: next, start: selection?.start ?? next.length, end: selection?.end ?? next.length },
          typing,
        );
      }
      refreshHistory((revision) => revision + 1);
    }
    beforeInput.current = null;
    sourceRequests.current.map(valueRef.current, next);
    valueRef.current = next;
    latest.current.onChange(next);
  }

  const visual = useVisualEditor({
    value,
    disabled,
    active: mode === 'visual',
    valueRef,
    emit,
    onRequestMath: props.onRequestMath,
    upload: (files) => {
      void uploadFiles(files);
    },
  });

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      for (const target of uploadTargets.current) target.cancel();
      uploadTargets.current.clear();
      sourceRequests.current.cancel();
      latest.current.onUploadingChange?.(false);
    };
  }, []);
  useEffect(() => {
    props.onUploadingChange?.(uploading > 0);
  }, [uploading, props.onUploadingChange]);
  useEffect(() => {
    if (disabled) for (const target of uploadTargets.current) target.cancel();
  }, [disabled]);

  useEffect(() => {
    if (mode !== 'split') return;
    let cancelled = false;
    const timer = setTimeout(() => {
      renderMarkdown(value)
        .then((next) => {
          if (!cancelled) {
            setHtml(next);
            setPreviewError('');
          }
        })
        .catch(() => {
          if (!cancelled) setPreviewError('预览渲染失败');
        });
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [value, mode]);

  function applySource(next: SourceSnapshot, record = true) {
    emit(next.value, next, false, record);
    requestAnimationFrame(() => {
      if (!mounted.current || latest.current.disabled) return;
      const ta = taRef.current;
      ta?.focus();
      ta?.setSelectionRange(next.start, next.end);
    });
  }

  function sourceSelection() {
    const current = valueRef.current;
    const header = readMetadata(current);
    if (header.error) {
      setUploadError('请先修复元数据，再使用正文工具');
      return null;
    }
    const ta = taRef.current;
    let start = ta?.selectionStart ?? current.length;
    let end = ta?.selectionEnd ?? current.length;
    if (start === end && start < header.prefix.length) start = end = header.prefix.length;
    else if (start < header.prefix.length) {
      setUploadError('请选择元数据之后的正文，再应用格式');
      return null;
    }
    return { start, end };
  }

  function insertSource(text: string, before = '', after = '', selection = sourceSelection()) {
    if (!selection || !mounted.current || latest.current.disabled) return;
    const current = valueRef.current;
    const { start, end } = selection;
    const middle = text || current.slice(start, end);
    const inserted = before + middle + after;
    const cursor = start + inserted.length;
    applySource({
      value: current.slice(0, start) + inserted + current.slice(end),
      start: text ? cursor : start + before.length,
      end: text ? cursor : start + before.length + middle.length,
    });
  }

  function run(action: EditorAction) {
    if (modeRef.current === 'visual' && !metadata.error) visual.run(action);
    else {
      if (action === 'undo' || action === 'redo') {
        if (latest.current.disabled) return;
        const next = sourceHistory.current[action](snapshot());
        if (next) {
          applySource(next, false);
          refreshHistory((revision) => revision + 1);
        }
        return;
      }
      const selection = sourceSelection();
      if (!selection) return;
      const next = sourceAction(valueRef.current, selection.start, selection.end, action);
      if (next) applySource(next);
    }
  }

  function requestMath() {
    if (modeRef.current === 'visual') {
      visual.requestMath();
      return;
    }
    const selection = sourceSelection();
    if (!selection) return;
    sourceRequests.current.cancel();
    const request = sourceRequests.current.capture(selection);
    const onSubmit = (latex: string, display = false) => {
      sourceRequests.current.release(request);
      if (!latex.trim() || request.invalid) return;
      insertSource(latex, display ? '\n$$\n' : '$', display ? '\n$$\n' : '$', request);
    };
    if (latest.current.onRequestMath) latest.current.onRequestMath({ latex: '', display: false, onSubmit });
    else {
      const latex = window.prompt('输入 LaTeX 公式', '');
      if (latex !== null) onSubmit(latex);
    }
  }

  function beginInput(): InputActions | null {
    if (modeRef.current === 'visual') return visual.beginInput();
    const selection = sourceSelection();
    if (!selection) return null;
    const request = sourceRequests.current.capture(selection);
    function submit(text: string, before = '', after = '') {
      sourceRequests.current.release(request);
      if (!request.invalid) insertSource(text, before, after, request);
    }
    return {
      link: (url) => {
        const selected = valueRef.current.slice(request.start, request.end);
        if (url) submit(selected || '链接文字', '[', `](${url})`);
        else submit(selected.replace(/^\[([\s\S]*)\]\([^\n]*\)$/, '$1'));
      },
      color: (color) => {
        const selected = valueRef.current.slice(request.start, request.end);
        if (color) submit(selected || '彩色文字', `<color=${color}>`, '</color>');
        else submit(selected.replace(/^<color=[^>]+>([\s\S]*)<\/color>$/, '$1'));
      },
      image: (url, alt) => submit(markdownImage(url, alt)),
      cancel: () => {
        request.invalid = true;
        sourceRequests.current.release(request);
      },
    };
  }

  function beginSourceUpload(): ImageUploadTarget | null {
    const selection = sourceSelection();
    if (!selection) return null;
    const request = sourceRequests.current.capture(selection);
    return {
      insert: (url, alt) => {
        if (request.invalid || !mounted.current || latest.current.disabled) return false;
        sourceRequests.current.release(request);
        const text = markdownImage(url, alt);
        insertSource(text, '', '', request);
        request.start += text.length;
        request.end = request.start;
        sourceRequests.current.retain(request);
        return true;
      },
      cancel: () => {
        request.invalid = true;
        sourceRequests.current.release(request);
      },
    };
  }

  function changeMode(target: Mode) {
    if ((target === 'visual') !== (modeRef.current === 'visual')) {
      for (const request of uploadTargets.current) request.cancel();
    }
    setSplitPane('source');
    setMode(target);
  }

  async function uploadFiles(files: FileList | File[]) {
    if (!mounted.current || latest.current.disabled) return;
    const images = Array.from(files).filter((file) => file.type.startsWith('image/'));
    if (!images.length) return;
    const target = modeRef.current === 'visual' ? visual.beginUpload() : beginSourceUpload();
    if (!target) return;
    uploadTargets.current.add(target);
    setUploadError('');
    setUploading((count) => count + images.length);
    try {
      for (const file of images) {
        const result = await uploadPostImage(file);
        if (!mounted.current || latest.current.disabled) return;
        const alt = file.name.replace(/\.[a-zA-Z0-9]+$/, '') || '图片';
        if (!target.insert(result.url, alt)) {
          setUploadError('正文或编辑模式已改变，上传的图片未插入，请重新添加');
          break;
        }
      }
    } catch (error) {
      if (mounted.current) setUploadError(error instanceof Error ? error.message : '图片上传失败');
    } finally {
      target.cancel();
      uploadTargets.current.delete(target);
      if (mounted.current) setUploading((count) => Math.max(0, count - images.length));
    }
  }

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    beforeInput.current = snapshot();
    if (
      (event.ctrlKey || event.metaKey) &&
      !event.altKey &&
      (event.key.toLowerCase() === 'z' || event.key.toLowerCase() === 'y')
    ) {
      event.preventDefault();
      run(event.key.toLowerCase() === 'y' || event.shiftKey ? 'redo' : 'undo');
      return;
    }
    if (event.key !== 'Tab') return;
    event.preventDefault();
    applySource(
      indentSource(
        valueRef.current,
        event.currentTarget.selectionStart,
        event.currentTarget.selectionEnd,
        event.shiftKey,
      ),
    );
  }
  function onPaste(event: ClipboardEvent<HTMLTextAreaElement>) {
    const files = event.clipboardData?.files;
    if (!disabled && files && Array.from(files).some((file) => file.type.startsWith('image/'))) {
      event.preventDefault();
      void uploadFiles(files);
    }
  }
  function onDrop(event: DragEvent<HTMLDivElement>) {
    setDragOver(false);
    const files = event.dataTransfer?.files;
    if (files?.length) {
      event.preventDefault();
      if (!disabled) void uploadFiles(files);
    }
  }

  const chars = metadata.body.replace(/\s/g, '').length;
  const visualMode = mode === 'visual' && !metadata.error;
  const toolDisabled = disabled || (mode === 'visual' && !!metadata.error);
  const modes = [
    { mode: 'visual' as const, label: '所见即所得', icon: IconEye },
    { mode: 'source' as const, label: '源码', icon: IconCode },
    { mode: 'split' as const, label: '双栏', icon: IconColumns },
  ];

  return (
    <div>
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-xs text-neutral-500">
        <div
          className="inline-flex rounded-lg border border-neutral-200 bg-neutral-50 p-0.5"
          role="group"
          aria-label="编辑模式"
        >
          {modes.map(({ mode: target, label, icon: Glyph }) => (
            <Button
              key={target}
              size="sm"
              disabled={disabled}
              variant={mode === target ? 'secondary' : 'ghost'}
              icon={<Glyph size={15} />}
              aria-pressed={mode === target}
              onClick={() => changeMode(target)}
              className={mode === target ? 'shadow-sm' : ''}
            >
              {label}
            </Button>
          ))}
        </div>
        <span>
          {chars} 字 · 预计阅读 {Math.max(1, Math.round(chars / 400))} 分钟
        </span>
      </div>
      {mode === 'visual' && metadataEditor && <div className="mb-3">{metadataEditor}</div>}
      {metadata.error && (
        <p role="alert" className="mb-2 rounded border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">
          {metadata.error}。原文已保留，请在源码中修复元数据。
        </p>
      )}
      <div
        data-preview-only={mode === 'split' && splitPane === 'preview' ? '' : undefined}
        className={`editor-surface relative overflow-hidden rounded-xl border bg-white ${dragOver ? 'border-neutral-900 ring-2 ring-neutral-200' : 'border-neutral-300'}`}
        onDragOver={(event) => {
          if (!event.dataTransfer.types.includes('Files')) return;
          event.preventDefault();
          if (!disabled) setDragOver(true);
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={onDrop}
      >
        <Toolbar
          disabled={toolDisabled}
          state={visualMode ? visual.viewRef.current?.state : undefined}
          view={visualMode ? visual.viewRef.current : null}
          run={run}
          canUndo={visualMode ? undefined : sourceHistory.current.canUndo}
          canRedo={visualMode ? undefined : sourceHistory.current.canRedo}
          math={requestMath}
          beginInput={beginInput}
          upload={(files) => {
            void uploadFiles(files);
          }}
          action={props.headerAction}
        />
        <div
          ref={visual.mountRef}
          hidden={!visualMode}
          aria-hidden={!visualMode}
          className={disabled ? 'opacity-60' : ''}
        />
        {!visualMode && (
          <div className={mode === 'split' ? 'editor-source-split' : ''} data-pane={splitPane}>
            {mode === 'split' && (
              <div
                className="editor-split-controls flex flex-wrap gap-2 border-b border-neutral-200 p-2"
                role="group"
                aria-label="窄屏双栏视图"
              >
                <Button aria-pressed={splitPane === 'source'} onClick={() => setSplitPane('source')}>
                  编辑源码
                </Button>
                <Button aria-pressed={splitPane === 'preview'} onClick={() => setSplitPane('preview')}>
                  查看预览
                </Button>
              </div>
            )}
            <div className="editor-split-source min-w-0">
              <Textarea
                ref={taRef}
                aria-label="Markdown 源码"
                value={value}
                disabled={disabled}
                onBeforeInput={() => {
                  beforeInput.current = snapshot();
                }}
                onChange={(event) =>
                  emit(event.target.value, { start: event.target.selectionStart, end: event.target.selectionEnd }, true)
                }
                onKeyDown={onKeyDown}
                onPaste={onPaste}
                spellCheck={false}
                placeholder="在这里写作…"
                className="editor-source rounded-none border-0 bg-transparent p-4 font-mono text-base leading-6 focus:ring-0 disabled:opacity-60 md:text-sm"
              />
            </div>
            {mode === 'split' && (
              <div className="editor-split-preview min-w-0 overflow-auto p-4 md:p-5">
                <div className="mb-3 text-xs text-neutral-400">实时预览</div>
                {previewError ? (
                  <p role="alert" className="text-sm text-red-600">
                    {previewError}
                  </p>
                ) : (
                  <div className="prose prose-neutral max-w-none text-sm" dangerouslySetInnerHTML={{ __html: html }} />
                )}
              </div>
            )}
          </div>
        )}
        {dragOver && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-neutral-900/5 text-sm font-medium">
            松开以上传图片
          </div>
        )}
      </div>
      <div className="mt-2 flex min-h-5 items-center justify-between gap-2 text-xs text-neutral-500">
        <span>
          {visualMode ? '段落起始 / 选择块样式 · 行内语法按空格确认 · 块简写按 Enter 转换' : '源码支持 Tab 缩进'} ·
          图片可粘贴或拖入
        </span>
        <span aria-live="polite">
          {uploading > 0 && `正在上传图片（${uploading}）…`}
          {uploadError && (
            <span role="alert" className="text-red-600">
              {uploadError}
            </span>
          )}
        </span>
      </div>
    </div>
  );
}
