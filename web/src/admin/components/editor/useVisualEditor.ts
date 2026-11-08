import { useEffect, useRef, useState } from 'react';
import type { MutableRefObject } from 'react';
import { Fragment, Slice } from 'prosemirror-model';
import type { Node as EditorNode } from 'prosemirror-model';
import { EditorState, TextSelection } from 'prosemirror-state';
import type { SelectionBookmark } from 'prosemirror-state';
import { EditorView } from 'prosemirror-view';
import { readMetadata } from '../../../lib/markdown-metadata';
import { normalizeColor } from '../../../lib/markdown-color';
import { MarkdownDocument } from './codec';
import { clipboardText, editorSchema as schema } from './schema';
import { editorNodeViews } from './nodeviews';
import type { MathRequest } from './nodeviews';
import { editorPlugins, runAction } from './commands';
import type { EditorAction } from './commands';
import type { InputActions } from './Toolbar';
import { quickInputPlugin } from './quick-input';
import type { ImageUploadTarget } from './upload-target';

interface Options {
  value: string;
  disabled?: boolean;
  active?: boolean;
  valueRef: MutableRefObject<string>;
  emit: (value: string) => void;
  onRequestMath?: (request: MathRequest) => void;
  upload: (files: FileList | File[]) => void;
}

/** ProseMirror owns document/selection/history; React owns surrounding controls. */
export function useVisualEditor(options: Options) {
  const mountRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const current = useRef(options);
  current.current = options;
  const [initial] = useState(() => new MarkdownDocument(readMetadata(options.value).body));
  const codec = useRef(initial);
  const bodyRef = useRef(readMetadata(options.value).body);
  const pending = useRef(
    new Set<{
      bookmark: SelectionBookmark;
      node?: EditorNode;
      pos?: number;
      invalid?: boolean;
      range?: { from: number; to: number };
    }>(),
  );
  const [revision, setRevision] = useState(0);
  function plugins() {
    return [quickInputPlugin(() => current.current.active !== false), ...editorPlugins()];
  }

  function requestMath(node?: EditorNode, getPos?: () => number | undefined) {
    const view = viewRef.current;
    if (!view?.editable) return;
    for (const old of pending.current) old.invalid = true;
    pending.current.clear();
    const ticket = { bookmark: view.state.selection.getBookmark(), node, pos: getPos?.(), invalid: false };
    pending.current.add(ticket);
    const submit = (latex: string, display = node?.type.name === 'math_block') => {
      pending.current.delete(ticket);
      if (viewRef.current !== view || !view.editable || ticket.invalid || !latex.trim()) return;
      const type = display ? schema.nodes.math_block : schema.nodes.inline_math;
      let tr = view.state.tr;
      if (ticket.node && ticket.pos !== undefined) {
        const existing = tr.doc.nodeAt(ticket.pos);
        if (existing?.type !== ticket.node.type) return;
        tr = tr.replaceWith(ticket.pos, ticket.pos + existing.nodeSize, type.create({ latex }));
      } else tr = tr.setSelection(ticket.bookmark.resolve(tr.doc)).replaceSelectionWith(type.create({ latex }));
      view.dispatch(tr.scrollIntoView());
      view.focus();
    };
    if (current.current.onRequestMath)
      current.current.onRequestMath({
        latex: node?.attrs.latex || '',
        display: node?.type.name === 'math_block',
        onSubmit: submit,
      });
    else {
      const latex = window.prompt('输入 LaTeX 公式', node?.attrs.latex || '');
      if (latex !== null) submit(latex);
      else pending.current.delete(ticket);
    }
  }

  useEffect(() => {
    const mount = mountRef.current;
    if (!mount) return;
    const view = new EditorView(mount, {
      state: EditorState.create({ schema, doc: codec.current.doc, plugins: plugins() }),
      editable: () => !current.current.disabled && !readMetadata(current.current.valueRef.current).error,
      attributes: {
        role: 'textbox',
        'aria-label': '所见即所得正文',
        'aria-multiline': 'true',
        class: 'ProseMirror editor-document',
      },
      nodeViews: editorNodeViews((node, pos) => requestMath(node, pos)),
      clipboardTextSerializer: clipboardText,
      clipboardTextParser: (text, context, _plain, currentView) => {
        const marks = currentView.state.storedMarks ?? context.marks();
        // Plain paste follows the explicit typing mode, including an empty
        // mark set after a completed shortcut. Rich HTML keeps its own marks.
        const paragraphs = text
          .split(/(?:\r\n?|\n)+/)
          .map((body) => schema.nodes.paragraph.create(null, body ? schema.text(body, marks) : null));
        return new Slice(Fragment.from(paragraphs), 1, 1);
      },
      handlePaste: (_view, event) => {
        const files = event.clipboardData?.files;
        if (view.editable && files && Array.from(files).some((file) => file.type.startsWith('image/'))) {
          current.current.upload(files);
          return true;
        }
        return false;
      },
      handleDOMEvents: {
        drop: (_view, event) => {
          // The surrounding React upload handler owns file drops. Do not also paste
          // browser-supplied HTML or a temporary local image into the document.
          if (event.dataTransfer?.files.length) {
            event.preventDefault();
            return true;
          }
          return false;
        },
        click: (_view, event) => {
          if ((event.target as HTMLElement).closest('a')) {
            event.preventDefault();
            return true;
          }
          return false;
        },
      },
      dispatchTransaction(tr) {
        const applied = view.state.applyTransaction(tr);
        for (const transaction of applied.transactions) {
          for (const ticket of pending.current) {
            if (ticket.range) {
              for (const map of transaction.mapping.maps) {
                const from: number = ticket.range.from;
                const to: number = ticket.range.to;
                map.forEach((start, end) => {
                  // Editing the captured text invalidates its replacement. A
                  // collapsed insertion point can still follow adjacent edits.
                  ticket.invalid ||= end > start ? start < to && end > from : start > from && start < to;
                });
                ticket.range = { from: map.map(from, 1), to: map.map(to, from === to ? 1 : -1) };
              }
            }
            ticket.bookmark = ticket.bookmark.map(transaction.mapping);
            if (ticket.pos !== undefined) {
              const mapped = transaction.mapping.mapResult(ticket.pos, 1);
              ticket.pos = mapped.pos;
              ticket.invalid ||= mapped.deletedAcross;
            }
          }
        }
        view.updateState(applied.state);
        setRevision((n) => n + 1);
        if (!applied.transactions.some((transaction) => transaction.docChanged)) return;
        const metadata = readMetadata(current.current.valueRef.current);
        if (metadata.error) return;
        const body = codec.current.serialize(view.state.doc);
        bodyRef.current = body;
        current.current.emit(metadata.prefix + body);
      },
    });
    viewRef.current = view;
    return () => {
      pending.current.clear();
      viewRef.current = null;
      view.destroy();
    };
    // The editor lifetime is independent of changing controlled value/callbacks.
  }, []);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const metadata = readMetadata(options.value);
    if (!metadata.error && metadata.body !== bodyRef.current) {
      for (const ticket of pending.current) ticket.invalid = true;
      pending.current.clear();
      codec.current = new MarkdownDocument(metadata.body);
      bodyRef.current = metadata.body;
      view.updateState(EditorState.create({ schema, doc: codec.current.doc, plugins: plugins() }));
      setRevision((n) => n + 1);
    }
    view.setProps({
      editable: () => !current.current.disabled && !readMetadata(current.current.valueRef.current).error,
    });
    view.dom.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('input,textarea').forEach((input) => {
      input.disabled = !view.editable;
    });
  }, [options.value, options.disabled, options.active]);

  function run(action: EditorAction) {
    if (viewRef.current) runAction(viewRef.current, action);
  }
  function mark(name: 'link' | 'color', value: string) {
    const view = viewRef.current;
    if (!view?.editable) return;
    const attrs = name === 'link' ? { href: value } : { color: normalizeColor(value) };
    if (name === 'color' && value && !attrs.color) return;
    const { from, to, empty } = view.state.selection;
    const type = schema.marks[name];
    const tr = view.state.tr;
    if (!value) {
      if (empty) tr.removeStoredMark(type);
      else tr.removeMark(from, to, type);
    } else if (empty) tr.addStoredMark(type.create(attrs));
    else tr.addMark(from, to, type.create(attrs));
    view.dispatch(tr);
    view.focus();
  }
  function image(url: string, alt = '图片') {
    const view = viewRef.current;
    if (!view?.editable) return;
    view.dispatch(view.state.tr.replaceSelectionWith(schema.nodes.image.create({ src: url, alt })).scrollIntoView());
    view.focus();
  }
  function beginUpload(): ImageUploadTarget | null {
    const view = viewRef.current;
    if (!view?.editable) return null;
    const { from, to } = view.state.selection;
    const ticket = { bookmark: view.state.selection.getBookmark(), invalid: false, range: { from, to } };
    pending.current.add(ticket);
    return {
      insert: (url, alt) => {
        if (ticket.invalid || viewRef.current !== view || !view.editable) return false;
        pending.current.delete(ticket);
        const captured = ticket.bookmark.resolve(view.state.doc);
        // Text bookmarks associate both ends to the right. Keep the captured
        // replacement's end to the left of newly typed adjacent text instead.
        const selection =
          captured instanceof TextSelection
            ? TextSelection.create(view.state.doc, ticket.range.from, ticket.range.to)
            : captured;
        const tr = view.state.tr.setSelection(selection);
        view.dispatch(tr.replaceSelectionWith(schema.nodes.image.create({ src: url, alt })).scrollIntoView());
        ticket.bookmark = view.state.selection.getBookmark();
        ticket.range = { from: view.state.selection.from, to: view.state.selection.to };
        pending.current.add(ticket);
        view.focus();
        return true;
      },
      cancel: () => {
        ticket.invalid = true;
        pending.current.delete(ticket);
      },
    };
  }
  function beginInput(): InputActions | null {
    const view = viewRef.current;
    if (!view?.editable) return null;
    const ticket = { bookmark: view.state.selection.getBookmark(), invalid: false };
    pending.current.add(ticket);
    function submit(apply: () => void) {
      pending.current.delete(ticket);
      if (ticket.invalid || viewRef.current !== view || !view?.editable) return;
      view.dispatch(view.state.tr.setSelection(ticket.bookmark.resolve(view.state.doc)));
      apply();
    }
    return {
      link: (url) => submit(() => mark('link', url)),
      color: (color) => submit(() => mark('color', color)),
      image: (url, alt) => submit(() => image(url, alt)),
      cancel: () => {
        ticket.invalid = true;
        pending.current.delete(ticket);
      },
    };
  }
  function selectEnd() {
    const view = viewRef.current;
    if (view) view.dispatch(view.state.tr.setSelection(TextSelection.atEnd(view.state.doc)));
  }
  return { mountRef, viewRef, revision, run, mark, image, beginUpload, requestMath, selectEnd, beginInput };
}
