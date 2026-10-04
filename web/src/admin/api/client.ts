/**
 * 后台 API client 骨架。
 *
 * 对应 Rust 侧 monoblog-api 的路由（见 crates/api/src/main.rs）：
 * - POST /api/admin/login  { password } -> { ok, expires_at }（Set-Cookie: session）
 * - POST /api/admin/logout
 * - GET  /api/admin/posts?status=&q=&limit=&offset= -> { posts, total }
 * - POST /api/admin/posts  （第 2 步接）
 * - GET/PUT/DELETE /api/admin/posts/:id  （第 2 步接）
 * - POST /api/admin/posts/:id/publish, /unpublish  （第 2 步接发布流水线）
 *
 * 会话靠 HttpOnly Cookie，fetch 必须带 credentials: 'include'。
 * 第 2 步在这里补全：文章增改删、发布/撤回、media 签名、相册、评论审核、
 * settings 读写、手动触发构建。
 */

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`/api${path}`, {
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    ...init,
  });
  if (res.status === 204) return undefined as T;
  const data = (await res.json()) as unknown;
  if (!res.ok) {
    const msg =
      (data as { error?: string } | null)?.error ?? `request failed: ${res.status}`;
    throw new ApiError(res.status, msg);
  }
  return data as T;
}

export interface PostDto {
  id: number;
  slug: string;
  title: string;
  content_md: string;
  summary: string;
  category_id: number | null;
  status: 'draft' | 'published';
  published_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface Page<T> {
  posts: T[];
  total: number;
}

export const adminApi = {
  login: (password: string) =>
    request<{ ok: boolean; expires_at: string }>('/admin/login', {
      method: 'POST',
      body: JSON.stringify({ password }),
    }),

  logout: () => request<{ ok: boolean }>('/admin/logout', { method: 'POST' }),

  listPosts: (params: { status?: string; q?: string; limit?: number; offset?: number } = {}) => {
    const qs = new URLSearchParams();
    if (params.status) qs.set('status', params.status);
    if (params.q) qs.set('q', params.q);
    qs.set('limit', String(params.limit ?? 20));
    qs.set('offset', String(params.offset ?? 0));
    return request<Page<PostDto>>(`/admin/posts?${qs.toString()}`);
  },

  getPost: (id: number) => request<PostDto>(`/admin/posts/${id}`),
};
