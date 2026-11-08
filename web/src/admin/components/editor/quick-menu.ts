import type { EditorView } from 'prosemirror-view';
import { paragraphAtCursor, convertSlash } from './quick-convert';
import type { BlockStyle } from './quick-convert';
import { buttonClassName } from '../ui';

const styles: { style: BlockStyle; label: string; hint: string; keywords: string }[] = [
  { style: 'paragraph', label: '正文', hint: '普通段落', keywords: 'text paragraph 正文段落' },
  ...[1, 2, 3, 4, 5, 6].map((level) => ({
    style: `heading${level}` as BlockStyle,
    label: `${level} 级标题`,
    hint: '#'.repeat(level),
    keywords: `h${level} heading${level} title 标题${level}`,
  })),
  { style: 'bullet', label: '无序列表', hint: '- 内容', keywords: 'list bullet ul 无序列表' },
  { style: 'ordered', label: '有序列表', hint: '1. 内容', keywords: 'list ordered ol 有序列表' },
  { style: 'task', label: '任务列表', hint: '- [ ] 内容', keywords: 'task checkbox todo 任务清单列表' },
  { style: 'quote', label: '引用', hint: '> 内容', keywords: 'quote blockquote 引用' },
  { style: 'code', label: '代码块', hint: '```', keywords: 'code pre 代码' },
];
interface SlashQuery {
  from: number;
  to: number;
  query: string;
}
let menuSequence = 0;

function slashQuery(view: EditorView): SlashQuery | null {
  const paragraph = paragraphAtCursor(view.state);
  if (!paragraph) return null;
  const { $from } = view.state.selection;
  const prefix = paragraph.textBetween(0, $from.parentOffset, '\n', '\ufffc');
  if (!/^\/[^\n\ufffc]{0,40}$/.test(prefix)) return null;
  return { from: $from.start(), to: $from.pos, query: prefix.slice(1) };
}

/** A PM-owned popup keeps focus/selection in the document while choosing blocks. */
export class QuickMenu {
  private element: HTMLDivElement;
  private query: SlashQuery | null = null;
  private matches = styles;
  private active = 0;
  private dismissed: number | null = null;
  private frame: number | undefined;
  private observer: ResizeObserver | null = null;
  private alive = true;

  constructor(
    private view: EditorView,
    private enabled: () => boolean,
  ) {
    this.element = document.createElement('div');
    this.element.id = `editor-quick-menu-${++menuSequence}`;
    this.element.className = 'editor-quick-menu';
    this.element.setAttribute('role', 'listbox');
    this.element.setAttribute('aria-label', '快速块样式');
    this.element.addEventListener('mousedown', this.keepFocus);
    document.addEventListener('pointerdown', this.outside);
    document.addEventListener('scroll', this.schedule, true);
    window.addEventListener('resize', this.schedule);
    window.visualViewport?.addEventListener('resize', this.schedule);
    window.visualViewport?.addEventListener('scroll', this.schedule);
    this.observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(this.schedule);
    this.observer?.observe(view.dom);
    this.update();
  }

  get open() {
    return this.query !== null && this.element.isConnected;
  }

  update = () => {
    if (!this.alive) return;
    const next = slashQuery(this.view);
    if (!next) this.dismissed = null;
    if (
      !this.enabled() ||
      !this.view.editable ||
      this.view.composing ||
      !this.view.hasFocus() ||
      !next ||
      this.dismissed === next.from
    ) {
      this.hide();
      return;
    }
    const queryChanged = this.query?.query !== next.query || this.query?.from !== next.from;
    this.query = next;
    const oldStyle = this.matches[this.active]?.style;
    const filter = next.query.trim().toLocaleLowerCase();
    this.matches = styles.filter((option) =>
      `${option.label} ${option.keywords} ${option.hint}`.toLocaleLowerCase().includes(filter),
    );
    this.active = queryChanged
      ? 0
      : Math.max(
          0,
          this.matches.findIndex((option) => option.style === oldStyle),
        );
    const newlyOpened = !this.element.isConnected;
    if (newlyOpened) document.body.append(this.element);
    if (queryChanged || newlyOpened) this.render();
    else this.updateActive();
    this.position();
  };

  keyboard(event: KeyboardEvent): boolean {
    if (!this.open) return false;
    if (event.key === 'Escape') {
      this.dismiss();
      return true;
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      this.active = Math.max(0, Math.min(this.matches.length - 1, this.active + (event.key === 'ArrowDown' ? 1 : -1)));
      this.updateActive();
      return true;
    }
    if (event.key === 'Enter' && this.matches.length) {
      this.choose(this.active);
      return true;
    }
    if (event.key === 'Tab') this.dismiss();
    return false;
  }

  dismiss() {
    this.dismissed = this.query?.from ?? null;
    this.hide();
  }
  suspend() {
    this.hide();
  }

  destroy() {
    this.alive = false;
    this.hide();
    this.element.removeEventListener('mousedown', this.keepFocus);
    document.removeEventListener('pointerdown', this.outside);
    document.removeEventListener('scroll', this.schedule, true);
    window.removeEventListener('resize', this.schedule);
    window.visualViewport?.removeEventListener('resize', this.schedule);
    window.visualViewport?.removeEventListener('scroll', this.schedule);
    if (this.frame !== undefined) window.cancelAnimationFrame(this.frame);
    this.observer?.disconnect();
  }

  private hide() {
    this.query = null;
    this.element.remove();
    this.view.dom.removeAttribute('aria-controls');
    this.view.dom.removeAttribute('aria-activedescendant');
  }

  private choose(index: number) {
    const option = this.matches[index];
    const query = this.query;
    if (!query || !option || !this.enabled() || !this.view.editable) return;
    const tr = convertSlash(this.view.state, query.from, query.to, option.style);
    this.dismiss();
    if (tr) this.view.dispatch(tr);
    this.view.focus();
  }

  private render() {
    this.element.replaceChildren();
    const heading = document.createElement('p');
    heading.className = 'editor-quick-menu-heading';
    heading.textContent = '块样式 · ↑↓ 选择 · Enter 确认';
    this.element.append(heading);
    if (!this.matches.length) {
      const empty = document.createElement('p');
      empty.className = 'editor-quick-menu-empty';
      empty.textContent = '没有匹配的样式';
      this.element.append(empty);
    }
    this.matches.forEach((option, index) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.tabIndex = -1;
      button.id = `${this.element.id}-${index}`;
      button.className = buttonClassName('ghost', 'sm', 'editor-quick-option');
      button.setAttribute('role', 'option');
      button.setAttribute('aria-selected', String(index === this.active));
      const label = document.createElement('span');
      label.textContent = option.label;
      const hint = document.createElement('span');
      hint.className = 'editor-quick-option-hint';
      hint.textContent = option.hint;
      button.append(label, hint);
      button.addEventListener('pointermove', () => {
        if (this.active !== index) {
          this.active = index;
          this.updateActive();
        }
      });
      button.addEventListener('click', () => this.choose(index));
      this.element.append(button);
    });
    this.updateActive();
  }

  private updateActive() {
    this.element
      .querySelectorAll('[role="option"]')
      .forEach((option, index) => option.setAttribute('aria-selected', String(index === this.active)));
    this.view.dom.setAttribute('aria-controls', this.element.id);
    if (this.matches.length) this.view.dom.setAttribute('aria-activedescendant', `${this.element.id}-${this.active}`);
    else this.view.dom.removeAttribute('aria-activedescendant');
    const selected = this.element.children[this.active + 1] as HTMLElement | undefined;
    if (selected) {
      if (selected.offsetTop < this.element.scrollTop) this.element.scrollTop = selected.offsetTop;
      else if (selected.offsetTop + selected.offsetHeight > this.element.scrollTop + this.element.clientHeight) {
        this.element.scrollTop = selected.offsetTop + selected.offsetHeight - this.element.clientHeight;
      }
    }
  }

  private position() {
    if (!this.open || !this.query) return;
    try {
      const rect = this.view.coordsAtPos(this.query.from);
      const viewport = window.visualViewport;
      const leftEdge = (viewport?.offsetLeft ?? 0) + 8;
      const topEdge = (viewport?.offsetTop ?? 0) + 8;
      const rightEdge = leftEdge + (viewport?.width ?? window.innerWidth) - 16;
      const bottomEdge = topEdge + (viewport?.height ?? window.innerHeight) - 16;
      if (rightEdge <= leftEdge || bottomEdge <= topEdge || rect.bottom < topEdge || rect.top > bottomEdge) {
        this.hide();
        return;
      }
      const width = Math.max(0, Math.min(320, rightEdge - leftEdge));
      const desired = Math.min(this.element.scrollHeight || 340, 340);
      const below = Math.max(0, bottomEdge - rect.bottom - 6);
      const above = Math.max(0, rect.top - topEdge - 6);
      const upwards = below < desired && above > below;
      const height = Math.min(desired, upwards ? above : below);
      const top = Math.max(topEdge, Math.min(upwards ? rect.top - height - 6 : rect.bottom + 6, bottomEdge - height));
      Object.assign(this.element.style, {
        position: 'fixed',
        left: `${Math.max(leftEdge, Math.min(rect.left, rightEdge - width))}px`,
        top: `${top}px`,
        width: `${width}px`,
        maxHeight: `${height}px`,
      });
    } catch {
      this.hide();
    }
  }

  private keepFocus = (event: MouseEvent) => event.preventDefault();
  private outside = (event: PointerEvent) => {
    if (event.target instanceof Node && !this.element.contains(event.target) && !this.view.dom.contains(event.target))
      this.dismiss();
  };
  private schedule = () => {
    if (!this.open || this.frame !== undefined) return;
    this.frame = window.requestAnimationFrame(() => {
      this.frame = undefined;
      this.position();
    });
  };
}
