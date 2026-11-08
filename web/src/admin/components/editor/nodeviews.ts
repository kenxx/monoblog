import type { Node as EditorNode } from 'prosemirror-model';
import type { EditorView, NodeView, NodeViewConstructor } from 'prosemirror-view';
import { renderMath } from '../../../lib/markdown-math';
import { inputCls } from '../ui';

export interface MathRequest {
  latex: string;
  display: boolean;
  onSubmit: (latex: string, display?: boolean) => void;
}

export function editorNodeViews(
  requestMath: (node: EditorNode, getPos: () => number | undefined) => void,
): Record<string, NodeViewConstructor> {
  const math: NodeViewConstructor = (node, _view, getPos) => {
    const dom = document.createElement(node.type.name === 'math_block' ? 'div' : 'span');
    dom.className = 'editor-math';
    dom.contentEditable = 'false';
    dom.title = '点击编辑公式';
    dom.setAttribute('role', 'button');
    dom.tabIndex = 0;
    function draw(current: EditorNode) {
      const result = renderMath(current.attrs.latex, current.type.name === 'math_block');
      dom.innerHTML = result.html;
      if (result.error) dom.title = `${result.error} · 点击编辑`;
      else dom.title = '点击编辑公式';
    }
    draw(node);
    dom.addEventListener('click', () => requestMath(node, getPos));
    dom.addEventListener('keydown', (event) => {
      if ((event as KeyboardEvent).key === 'Enter') {
        event.preventDefault();
        requestMath(node, getPos);
      }
    });
    return {
      dom,
      update(next) {
        if (next.type !== node.type) return false;
        node = next;
        draw(next);
        return true;
      },
      stopEvent: () => true,
      ignoreMutation: () => true,
    };
  };
  return {
    inline_math: math,
    math_block: math,
    raw_block: (node, view, getPos) => rawBlock(node, view, getPos),
    raw_inline: (node, view, getPos) => rawInline(node, view, getPos),
    list_item: (node, view, getPos) => taskItem(node, view, getPos),
  };
}

function rawBlock(node: EditorNode, view: EditorView, getPos: () => number | undefined): NodeView {
  const dom = document.createElement('div');
  dom.className = 'editor-raw-block';
  const label = document.createElement('div');
  label.textContent = `${node.attrs.kind} 原文（保留并可编辑）`;
  const input = document.createElement('textarea');
  input.className = inputCls;
  input.setAttribute('aria-label', '原文块');
  input.value = node.attrs.source;
  input.rows = Math.max(2, Math.min(12, input.value.split('\n').length));
  input.disabled = !view.editable;
  dom.append(label, input);
  input.addEventListener('input', () => {
    const pos = getPos();
    if (pos !== undefined && view.editable)
      view.dispatch(view.state.tr.setNodeMarkup(pos, undefined, { ...node.attrs, source: input.value }));
  });
  return {
    dom,
    update(next) {
      if (next.type !== node.type) return false;
      node = next;
      if (input.value !== next.attrs.source) input.value = next.attrs.source;
      input.disabled = !view.editable;
      return true;
    },
    stopEvent: () => true,
    ignoreMutation: () => true,
  };
}

function rawInline(node: EditorNode, view: EditorView, getPos: () => number | undefined): NodeView {
  const dom = document.createElement('span');
  dom.className = 'editor-raw-inline';
  dom.contentEditable = 'false';
  dom.textContent = node.attrs.source;
  dom.title = '双击编辑原文';
  dom.addEventListener('dblclick', () => {
    if (!view.editable) return;
    const source = window.prompt('编辑原文语法', node.attrs.source);
    const pos = getPos();
    if (source !== null && pos !== undefined) view.dispatch(view.state.tr.setNodeMarkup(pos, undefined, { source }));
  });
  return {
    dom,
    update(next) {
      if (next.type !== node.type) return false;
      node = next;
      dom.textContent = next.attrs.source;
      return true;
    },
    ignoreMutation: () => true,
  };
}

function taskItem(node: EditorNode, view: EditorView, getPos: () => number | undefined): NodeView {
  const dom = document.createElement('li');
  const checkbox = document.createElement('input');
  checkbox.type = 'checkbox';
  checkbox.className =
    'h-4 w-4 shrink-0 rounded border-neutral-300 accent-neutral-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-neutral-400';
  checkbox.contentEditable = 'false';
  checkbox.setAttribute('aria-label', '任务完成');
  const contentDOM = document.createElement('div');
  dom.append(checkbox, contentDOM);
  function draw() {
    checkbox.hidden = node.attrs.checked === null;
    checkbox.checked = node.attrs.checked === true;
    checkbox.disabled = !view.editable;
    dom.classList.toggle('editor-task', node.attrs.checked !== null);
  }
  draw();
  checkbox.addEventListener('change', () => {
    const pos = getPos();
    if (view.editable && pos !== undefined)
      view.dispatch(view.state.tr.setNodeMarkup(pos, undefined, { checked: checkbox.checked }));
  });
  return {
    dom,
    contentDOM,
    update(next) {
      if (next.type !== node.type) return false;
      node = next;
      draw();
      return true;
    },
    stopEvent: (event) => event.target === checkbox,
  };
}
