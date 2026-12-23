/**
 * 评论岛（渐进增强，独立入口 src/comments.ts）。
 *
 * 只在 commentsEnabled=true 的文章页注入。评论列表与提交表单都由
 * 这段脚本在浏览器里渲染并调用公开 API；无 JS 时页面不显示评论区。
 *
 * API（由 Rust 服务提供）：
 * - GET  /api/public/posts/:slug/comments  已通过审核的评论列表
 * - POST /api/public/posts/:slug/comments  {author_name, author_email?, content}
 * API 基地址取发布时环境变量 PUBLIC_API_BASE（默认 "" 即同源），
 * 以 data-api-base 属性写在挂载点上。
 *
 * 提交成功只提示“已提交，审核后展示”，不即时回显未审内容（计划书 6.2 / 9.1）。
 * 评论内容一律按纯文本渲染（textContent），不解析 HTML。
 */

export interface CommentItem {
  id: number | string;
  authorName: string;
  content: string;
  createdAt: string;
}

/** 把后端返回的各种形状归一化为 CommentItem[]（防御性解析）。 */
export function normalizeComments(raw: unknown): CommentItem[] {
  const list = Array.isArray(raw)
    ? raw
    : ((raw as { comments?: unknown; data?: unknown } | null)?.comments ?? (raw as { data?: unknown } | null)?.data);
  if (!Array.isArray(list)) return [];
  const out: CommentItem[] = [];
  for (const item of list) {
    if (typeof item !== 'object' || item === null) continue;
    const o = item as Record<string, unknown>;
    const authorName = str(o['author_name'] ?? o['authorName'] ?? o['name']);
    const content = str(o['content'] ?? o['body'] ?? o['text']);
    if (!authorName || !content) continue;
    out.push({
      id: typeof o['id'] === 'number' || typeof o['id'] === 'string' ? o['id'] : out.length,
      authorName,
      content,
      createdAt: str(o['created_at'] ?? o['createdAt'] ?? o['date'] ?? ''),
    });
  }
  return out;
}

function str(v: unknown): string {
  return typeof v === 'string' ? v : '';
}

function formatDate(iso: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 10);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

function el(tag: string, className: string, text?: string): HTMLElement {
  const e = document.createElement(tag);
  e.className = className;
  if (text !== undefined) e.textContent = text;
  return e;
}

function renderList(mount: HTMLElement, comments: CommentItem[]): void {
  const list = mount.querySelector('[data-comments-list]');
  if (!list) return;
  list.replaceChildren();
  if (comments.length === 0) {
    list.appendChild(el('p', 'comments-empty', '暂无评论，来抢沙发吧。'));
    return;
  }
  const ul = el('ul', 'comments-items');
  for (const c of comments) {
    const li = el('li', 'comments-item');
    const head = el('div', 'comments-head');
    head.appendChild(el('span', 'comments-author', c.authorName));
    if (c.createdAt) head.appendChild(el('time', 'comments-date', formatDate(c.createdAt)));
    li.appendChild(head);
    li.appendChild(el('p', 'comments-content', c.content));
    ul.appendChild(li);
  }
  list.appendChild(ul);
}

function showStatus(mount: HTMLElement, message: string, isError: boolean): void {
  let box = mount.querySelector('[data-comments-status]');
  if (!box) {
    box = el('p', 'comments-status');
    box.setAttribute('data-comments-status', '');
    box.setAttribute('role', 'status');
    mount.querySelector('[data-comments-form-wrap]')?.appendChild(box);
  }
  box.textContent = message;
  box.classList.toggle('comments-error', isError);
}

function buildForm(mount: HTMLElement, slug: string, apiBase: string): void {
  const wrap = mount.querySelector('[data-comments-form-wrap]');
  if (!wrap) return;

  const form = el('form', 'comments-form') as HTMLFormElement;
  let submitting = false;

  const nameLabel = el('label', 'comments-label', '昵称 *');
  const nameInput = el('input', 'comments-input') as HTMLInputElement;
  nameInput.name = 'author_name';
  nameInput.required = true;
  nameInput.maxLength = 50;
  nameLabel.appendChild(nameInput);

  const emailLabel = el('label', 'comments-label', '邮箱（不公开，可选）');
  const emailInput = el('input', 'comments-input') as HTMLInputElement;
  emailInput.name = 'author_email';
  emailInput.type = 'email';
  emailInput.maxLength = 120;
  emailInput.autocomplete = 'email';
  emailLabel.appendChild(emailInput);

  const contentLabel = el('label', 'comments-label', '评论 *');
  const contentInput = el('textarea', 'comments-input') as HTMLTextAreaElement;
  contentInput.name = 'content';
  contentInput.required = true;
  contentInput.rows = 4;
  contentInput.maxLength = 2000;
  contentLabel.appendChild(contentInput);

  const submit = el('button', 'comments-submit', '提交评论') as HTMLButtonElement;
  submit.type = 'submit';

  form.append(nameLabel, emailLabel, contentLabel, submit);

  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    if (submitting) return;
    if (!form.reportValidity()) return;
    const authorName = nameInput.value.trim();
    const content = contentInput.value.trim();
    const submittedValue = contentInput.value;
    if (!authorName || !content) {
      showStatus(mount, '请填写昵称和评论内容。', true);
      return;
    }
    submitting = true;
    submit.disabled = true;
    try {
      const res = await fetch(`${apiBase}/api/public/posts/${encodeURIComponent(slug)}/comments`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          author_name: authorName,
          ...(emailInput.value.trim() ? { author_email: emailInput.value.trim() } : {}),
          content,
        }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      if (contentInput.value === submittedValue) contentInput.value = '';
      showStatus(mount, '已提交，审核后展示', false);
    } catch {
      showStatus(mount, '提交失败，请稍后重试。', true);
    } finally {
      submitting = false;
      submit.disabled = false;
    }
  });

  wrap.appendChild(form);
}

async function boot(mount: HTMLElement): Promise<void> {
  const slug = mount.getAttribute('data-slug');
  if (!slug) return;
  const apiBase = mount.getAttribute('data-api-base') ?? '';

  const title = el('h2', 'comments-title', '评论');
  const listWrap = el('div', '');
  listWrap.setAttribute('data-comments-list', '');
  const formWrap = el('div', '');
  formWrap.setAttribute('data-comments-form-wrap', '');
  mount.append(title, listWrap, formWrap);
  buildForm(mount, slug, apiBase);

  let rows: CommentItem[] = [];
  let cursor: number | null = null;
  let loading = false;
  const more = el('button', 'comments-submit', '加载更多评论') as HTMLButtonElement;
  more.type = 'button';
  more.hidden = true;
  mount.insertBefore(more, formWrap);
  const status = el('p', 'comments-empty');
  status.setAttribute('role', 'status');
  mount.insertBefore(status, formWrap);

  async function load(after: number | null) {
    if (loading) return;
    loading = true;
    more.disabled = true;
    status.textContent = '';
    try {
      const suffix = after === null ? '' : `?after=${after}`;
      const res = await fetch(`${apiBase}/api/public/posts/${encodeURIComponent(slug ?? '')}/comments${suffix}`);
      if (res.status === 404) {
        mount.remove();
        return;
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data: unknown = await res.json();
      const incoming = normalizeComments(data);
      rows = after === null ? incoming : [...rows, ...incoming];
      renderList(mount, rows);
      const next = (data as { next_cursor?: unknown } | null)?.next_cursor;
      cursor = typeof next === 'number' && Number.isSafeInteger(next) && next > (after ?? 0) ? next : null;
      more.hidden = cursor === null;
    } catch {
      status.textContent = after === null ? '评论加载失败，请稍后刷新重试。' : '未能加载更多评论，请重试。';
    } finally {
      loading = false;
      more.disabled = false;
    }
  }
  more.addEventListener('click', () => {
    if (cursor !== null) void load(cursor);
  });
  await load(null);
}

function init(): void {
  initComments(document);
}

const initialized = new WeakSet<HTMLElement>();

/** 扫描 scope 下的 [data-comments] 挂载点并启动（导出以便测试）。 */
export function initComments(scope: ParentNode = document): void {
  for (const mount of scope.querySelectorAll<HTMLElement>('[data-comments]')) {
    if (initialized.has(mount)) continue;
    initialized.add(mount);
    void boot(mount);
  }
}

if (typeof document !== 'undefined') {
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init, { once: true });
  } else {
    init();
  }
}
