import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import {
  IconBold,
  IconItalic,
  IconStrikethrough,
  IconHighlight,
  IconH2,
  IconBlockquote,
  IconList,
  IconListNumbers,
  IconCheckbox,
  IconCode,
  IconTable,
  IconPhoto,
  IconLink,
  IconPalette,
  IconMath,
  IconArrowBackUp,
  IconArrowForwardUp,
} from '@tabler/icons-react';
import type { Icon } from '@tabler/icons-react';
import type { EditorState } from 'prosemirror-state';
import type { EditorView } from 'prosemirror-view';
import { normalizeColor } from '../../../lib/markdown-color';
import { actionActive } from './commands';
import type { EditorAction } from './commands';
import { displayUrl } from './schema';
import { Button, IconButton, Input } from '../ui';
import { Dialog } from '../Dialog';

export interface InputActions {
  link: (url: string) => void;
  image: (url: string, alt: string) => void;
  color: (color: string) => void;
  cancel: () => void;
}

interface Props {
  disabled?: boolean;
  state?: EditorState;
  view?: EditorView | null;
  run: (action: EditorAction) => void;
  math: () => void;
  upload: (files: FileList | File[]) => void;
  beginInput: () => InputActions | null;
  canUndo?: boolean;
  canRedo?: boolean;
  action?: ReactNode;
}

const actions: { action: EditorAction; label: string; icon: Icon }[] = [
  { action: 'bold', label: '加粗', icon: IconBold },
  { action: 'italic', label: '斜体', icon: IconItalic },
  { action: 'strike', label: '删除线', icon: IconStrikethrough },
  { action: 'heading', label: '标题', icon: IconH2 },
  { action: 'highlight', label: '高亮', icon: IconHighlight },
  { action: 'quote', label: '引用', icon: IconBlockquote },
  { action: 'bullet', label: '无序列表', icon: IconList },
  { action: 'ordered', label: '有序列表', icon: IconListNumbers },
  { action: 'task', label: '任务列表', icon: IconCheckbox },
  { action: 'code', label: '代码块', icon: IconCode },
  { action: 'table', label: '表格', icon: IconTable },
];

function Tool({
  icon: Glyph,
  label,
  active,
  disabled,
  onClick,
}: {
  icon: Icon;
  label: string;
  active?: boolean;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <IconButton
      label={label}
      icon={<Glyph size={18} stroke={1.7} />}
      aria-pressed={active}
      disabled={disabled}
      onMouseDown={(event) => event.preventDefault()}
      onClick={onClick}
      variant={active ? 'selected' : 'ghost'}
      className="h-8 w-8 rounded"
    />
  );
}

export function Toolbar(props: Props) {
  const [dialog, setDialog] = useState<'link' | 'image' | 'color' | null>(null);
  const [input, setInput] = useState('');
  const [alt, setAlt] = useState('');
  const [error, setError] = useState('');
  const [position, setPosition] = useState<{ top: number; left: number } | null>(null);
  const inputActions = useRef<InputActions | null>(null);
  useEffect(() => {
    const view = props.view;
    function update() {
      if (!view || view.state.selection.empty || !view.hasFocus()) {
        setPosition(null);
        return;
      }
      try {
        const rect = view.coordsAtPos(view.state.selection.from);
        setPosition({
          top: Math.max(8, rect.top - 44),
          left: Math.max(8, Math.min(rect.left, window.innerWidth - 140)),
        });
      } catch {
        setPosition(null);
      }
    }
    update();
    window.addEventListener('resize', update);
    window.addEventListener('scroll', update, true);
    const onFocus = () => queueMicrotask(update);
    view?.dom.addEventListener('focus', onFocus, true);
    view?.dom.addEventListener('blur', onFocus, true);
    return () => {
      window.removeEventListener('resize', update);
      window.removeEventListener('scroll', update, true);
      view?.dom.removeEventListener('focus', onFocus, true);
      view?.dom.removeEventListener('blur', onFocus, true);
    };
  }, [props.state, props.view]);
  function close() {
    inputActions.current?.cancel();
    inputActions.current = null;
    setDialog(null);
  }
  function open(kind: 'link' | 'image' | 'color') {
    const actions = props.beginInput();
    if (!actions) return;
    inputActions.current = actions;
    setDialog(kind);
    setInput(kind === 'color' ? '#2563eb' : '');
    setAlt('');
    setError('');
  }
  function submit() {
    if (!dialog || props.disabled) return;
    const value = input.trim();
    if (dialog === 'color') {
      const color = normalizeColor(value);
      if (value && !color) {
        setError('请输入有效颜色，例如 #2563eb、red 或 rgb(30, 40, 50)');
        return;
      }
      inputActions.current?.color(color || '');
    } else {
      if (value && !displayUrl(value)) {
        setError('请输入 http(s) 或站内相对地址');
        return;
      }
      if (dialog === 'image') {
        if (!value) {
          setError('请填写图片地址');
          return;
        }
        inputActions.current?.image(value, alt.trim() || '图片');
      } else inputActions.current?.link(value);
    }
    close();
  }
  return (
    <>
      <div
        role="toolbar"
        aria-label="正文格式"
        className="editor-format-toolbar flex flex-wrap items-center gap-0.5 rounded-lg bg-neutral-50/70 p-1.5"
      >
        <Tool
          icon={IconArrowBackUp}
          label="撤销"
          disabled={props.disabled || props.canUndo === false}
          onClick={() => props.run('undo')}
        />
        <Tool
          icon={IconArrowForwardUp}
          label="重做"
          disabled={props.disabled || props.canRedo === false}
          onClick={() => props.run('redo')}
        />
        {actions.map(({ action, label, icon }) => (
          <Tool
            key={action}
            icon={icon}
            label={label}
            active={props.state ? actionActive(props.state, action) : false}
            disabled={props.disabled}
            onClick={() => props.run(action)}
          />
        ))}
        <Tool icon={IconLink} label="链接" disabled={props.disabled} onClick={() => open('link')} />
        <Tool icon={IconPhoto} label="图片" disabled={props.disabled} onClick={() => open('image')} />
        <Tool icon={IconPalette} label="文字颜色" disabled={props.disabled} onClick={() => open('color')} />
        <Tool icon={IconMath} label="公式" disabled={props.disabled} onClick={props.math} />
        {props.action}
      </div>
      {props.state && !props.state.selection.empty && !props.disabled && position && (
        <div role="toolbar" aria-label="选中文本快捷格式" className="editor-selection-tools" style={position}>
          <Tool icon={IconBold} label="选中文字加粗" onClick={() => props.run('bold')} />
          <Tool icon={IconItalic} label="选中文字斜体" onClick={() => props.run('italic')} />
          <Tool icon={IconLink} label="选中文字链接" onClick={() => open('link')} />
        </div>
      )}
      {dialog && (
        <Dialog
          title={dialog === 'color' ? '文字颜色' : dialog === 'image' ? '插入图片' : '编辑链接'}
          onClose={close}
          className="max-w-md"
        >
          <form
            className="space-y-3"
            onSubmit={(event) => {
              event.preventDefault();
              submit();
            }}
          >
            <label className="block text-sm">
              {dialog === 'color' ? '颜色（留空移除）' : '地址（链接留空移除）'}
              <Input
                autoFocus
                aria-label={dialog === 'color' ? '颜色值' : '地址'}
                value={input}
                onChange={(event) => setInput(event.target.value)}
                className="mt-1"
              />
            </label>
            {dialog === 'image' && (
              <>
                <label className="block text-sm">
                  图片说明
                  <Input
                    aria-label="图片说明"
                    value={alt}
                    onChange={(event) => setAlt(event.target.value)}
                    className="mt-1"
                  />
                </label>
                <label className="block cursor-pointer rounded border border-dashed border-neutral-300 p-3 text-center text-sm hover:bg-neutral-50">
                  上传本地图片
                  <Input
                    className="sr-only"
                    type="file"
                    accept="image/*"
                    multiple
                    disabled={props.disabled}
                    onChange={(event) => {
                      if (event.target.files?.length) {
                        props.upload(event.target.files);
                        close();
                      }
                    }}
                  />
                </label>
              </>
            )}
            {error && (
              <p role="alert" className="text-sm text-red-600">
                {error}
              </p>
            )}
            <div className="flex justify-end gap-2">
              <Button size="sm" onClick={close}>
                取消
              </Button>
              <Button size="sm" type="submit" disabled={props.disabled} variant="primary">
                确定
              </Button>
            </div>
          </form>
        </Dialog>
      )}
    </>
  );
}
