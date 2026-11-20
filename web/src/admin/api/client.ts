/**
 * 后台 API client（完整版）。
 *
 * 对应 Rust 侧 monoblog-api 的 /api/admin/* 路由（见 crates/api/src/main.rs）。
 * 约定：
 * - JSON 全部 snake_case；
 * - 会话靠 HttpOnly Cookie，fetch 必须带 credentials: 'include'；
 * - 任何请求返回 401 时，触发 setUnauthorizedHandler 注册的回调（App 里注册为跳登录页）。
 */

import { request } from './request';
import { prepareAlbumMedia } from './media';
export { ApiError, setUnauthorizedHandler } from './request';

function qs(params: Record<string, string | number | undefined>): string {
  const s = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== '') s.set(k, String(v));
  }
  const str = s.toString();
  return str ? `?${str}` : '';
}

/* ---------------- 文章 ---------------- */

export interface TagDto {
  id: number;
  name: string;
  slug: string;
}

export interface CategoryDto {
  id: number;
  name: string;
  slug: string;
  description: string;
  sort_order: number;
}

export type PostStatus = 'draft' | 'published';

export interface PostDto {
  id: number;
  revision: number;
  slug: string;
  title: string;
  content_md: string;
  cover_url?: string | null;
  summary: string;
  category_id: number | null;
  status: PostStatus;
  is_page: boolean;
  nav_order: number;
  comments_enabled: boolean;
  published_at: string | null;
  created_at: string;
  updated_at: string;
  /** 详情接口返回 */
  tags?: TagDto[];
}

export interface PostInput {
  title: string;
  slug?: string;
  content_md?: string;
  cover_url?: string | null;
  summary?: string;
  category_id?: number | null;
  tags?: number[];
  comments_enabled?: boolean;
  is_page?: boolean;
  nav_order?: number;
  status?: PostStatus;
}

export type PostPatch = Partial<PostInput>;

export type PostSummaryDto = Pick<
  PostDto,
  'id' | 'title' | 'slug' | 'summary' | 'cover_url' | 'status' | 'is_page' | 'revision'
>;

export interface PostPageResult {
  posts: PostSummaryDto[];
  total: number;
}

/* ---------------- 媒体（图床） ---------------- */

export interface MediaSignResult {
  upload_url: string;
  key: string;
  public_url: string;
  expires_in: number;
}

export interface MediaCompleteResult {
  id: number;
  s3_key: string;
  url: string;
  kind: 'image' | 'file';
  size: number;
  created_at: string;
}

/* ---------------- 相册 ---------------- */

export interface AlbumDto {
  id: number;
  name: string;
  slug: string;
  description: string;
  cover_photo_id: number | null;
  cover_url: string | null;
  photo_count: number;
  created_at: string;
  updated_at: string;
}

export type AlbumMediaType = 'image' | 'live_photo' | 'video';

export interface AlbumMediaFields {
  media_type?: AlbumMediaType;
  original_url?: string;
  video_url?: string;
  motion_original_url?: string;
  duration_ms?: number | null;
}

export interface PhotoDto extends AlbumMediaFields {
  id: number;
  album_id: number;
  s3_key: string;
  url: string;
  thumb_url: string | null;
  caption: string;
  taken_at: string | null;
  sort_order: number;
  created_at: string;
}

export interface AlbumInput {
  name: string;
  slug?: string;
  description?: string;
}

/** 自动文章相册独立于手动上传相册；始终可在后台查看。 */
export interface ArticleGalleryDto {
  name: string;
  description: string;
  enabled: boolean;
  posts: Pick<PostDto, 'id' | 'slug' | 'title' | 'content_md' | 'cover_url' | 'published_at'>[];
}

export interface AddPhotoInput extends AlbumMediaFields {
  s3_key: string;
  url: string;
  thumb_url?: string;
  caption?: string;
  taken_at?: string;
}

/** 照片更新体；taken_at=null 清除拍摄时间，省略字段则保留。 */
export interface PhotoPatch {
  caption?: string;
  taken_at?: string | null;
  sort_order?: number;
}

/* ---------------- 评论 ---------------- */

export type CommentStatus = 'pending' | 'approved' | 'rejected' | 'spam';

export interface CommentDto {
  id: number;
  post_id: number;
  post_title: string;
  author_name: string;
  content: string;
  status: CommentStatus;
  created_at: string;
}

export type CommentAction = 'approve' | 'reject' | 'spam';

/* ---------------- 构建 ---------------- */

export interface BuildHistory {
  builds: BuildRecord[];
  last?: BuildRecord | null;
  active_release?: {
    release: string;
    content_version: string | null;
    activated_at: string | null;
    s3: string | null;
  } | null;
  content_pending?: boolean | null;
  building?: boolean;
  reconciliation_pending?: boolean;
}

export interface BuildResult {
  ok: boolean;
  duration_ms: number;
  pages: number;
  warnings: number;
  rendered?: number | null;
  reused?: number | null;
  removed?: number | null;
  failure_stage?: string | null;
  log: string;
}

export interface BuildRecord {
  id?: number;
  started_at: string;
  finished_at?: string | null;
  duration_ms: number;
  pages: number | null;
  warnings: number | null;
  rendered?: number | null;
  reused?: number | null;
  removed?: number | null;
  ok: boolean;
  failure_stage?: string | null;
  log?: string;
}

/* ---------------- 对象存储 ---------------- */

export interface StorageConfigDto {
  enabled: boolean;
  bucket: string;
  region: string;
  endpoint: string;
  public_base: string;
  sync_site: boolean;
  access_key_set: boolean;
  secret_key_set: boolean;
  source: 'database' | 'environment' | 'none';
}

export interface StorageConfigInput {
  enabled: boolean;
  bucket: string;
  region: string;
  endpoint: string;
  public_base: string;
  sync_site: boolean;
  /** 省略或空白保留已有凭证；读取接口只返回是否已保存。 */
  access_key?: string;
  secret_key?: string;
  clear_credentials: boolean;
}

/* ---------------- client ---------------- */

function articleRevisionHeaders(revision: number): Record<string, string> {
  return { 'Content-Type': 'application/json', 'If-Match': `"${revision}"` };
}

export const adminApi = {
  /* 会话 */
  login: (password: string) =>
    request<{ ok: boolean; expires_at: string }>('/admin/login', {
      method: 'POST',
      body: JSON.stringify({ password }),
    }),

  logout: () => request<{ ok: boolean }>('/admin/logout', { method: 'POST' }),

  /* 文章 */
  listPosts: (params: { status?: string; q?: string; limit?: number; offset?: number } = {}) =>
    request<PostPageResult>(
      `/admin/posts${qs({ status: params.status, q: params.q, limit: params.limit ?? 20, offset: params.offset ?? 0 })}`,
    ),

  createPost: (input: PostInput) => request<PostDto>('/admin/posts', { method: 'POST', body: JSON.stringify(input) }),

  previewSlug: (text: string) =>
    request<{ slug: string }>('/admin/slug', { method: 'POST', body: JSON.stringify({ text }) }),

  getPost: (id: number) => request<PostDto>(`/admin/posts/${id}`),

  updatePost: (id: number, patch: PostPatch, revision: number) =>
    request<PostDto>(`/admin/posts/${id}`, {
      method: 'PUT',
      headers: articleRevisionHeaders(revision),
      body: JSON.stringify(patch),
    }),

  deletePost: (id: number, revision: number) =>
    request<void>(`/admin/posts/${id}`, { method: 'DELETE', headers: articleRevisionHeaders(revision) }),

  publishPost: (id: number, revision: number) =>
    request<PostDto>(`/admin/posts/${id}/publish`, { method: 'POST', headers: articleRevisionHeaders(revision) }),

  unpublishPost: (id: number, revision: number) =>
    request<PostDto>(`/admin/posts/${id}/unpublish`, { method: 'POST', headers: articleRevisionHeaders(revision) }),

  /** 导航页（is_page 文章） */
  listPages: () => request<{ pages: PostDto[] }>('/admin/pages'),

  reorderPages: (ids: number[]) =>
    request<{ pages: PostDto[] }>('/admin/pages/reorder', {
      method: 'POST',
      body: JSON.stringify({ ids }),
    }),

  /* 分类 */
  listCategories: () => request<{ categories: CategoryDto[] }>('/admin/categories'),

  createCategory: (input: { name: string; slug?: string; description?: string; sort_order?: number }) =>
    request<CategoryDto>('/admin/categories', {
      method: 'POST',
      body: JSON.stringify(input),
    }),

  updateCategory: (id: number, patch: { name?: string; slug?: string; description?: string; sort_order?: number }) =>
    request<CategoryDto>(`/admin/categories/${id}`, {
      method: 'PUT',
      body: JSON.stringify(patch),
    }),

  deleteCategory: (id: number) => request<void>(`/admin/categories/${id}`, { method: 'DELETE' }),

  /* 标签 */
  listTags: () => request<{ tags: TagDto[] }>('/admin/tags'),

  createTag: (input: { name: string; slug?: string }) =>
    request<TagDto>('/admin/tags', { method: 'POST', body: JSON.stringify(input) }),

  updateTag: (id: number, patch: { name?: string; slug?: string }) =>
    request<TagDto>(`/admin/tags/${id}`, { method: 'PUT', body: JSON.stringify(patch) }),

  deleteTag: (id: number) => request<void>(`/admin/tags/${id}`, { method: 'DELETE' }),

  mergeTags: (from_id: number, to_id: number) =>
    request<{ ok: boolean }>('/admin/tags/merge', {
      method: 'POST',
      body: JSON.stringify({ from_id, to_id }),
    }),

  /* 媒体（图床） */
  prepareAlbumMedia,
  signMedia: (input: { filename: string; content_type: string; kind: 'image' | 'file'; album_slug?: string }) =>
    request<MediaSignResult>('/admin/media/sign', {
      method: 'POST',
      body: JSON.stringify(input),
    }),

  completeMedia: (input: { key: string; url: string; kind: 'image' | 'file'; size: number }) =>
    request<MediaCompleteResult>('/admin/media/complete', {
      method: 'POST',
      body: JSON.stringify(input),
    }),

  /* 相册 */
  listAlbums: () => request<{ albums: AlbumDto[] }>('/admin/albums'),

  getArticleGallery: () => request<ArticleGalleryDto>('/admin/article-gallery'),

  createAlbum: (input: AlbumInput) =>
    request<AlbumDto>('/admin/albums', { method: 'POST', body: JSON.stringify(input) }),

  updateAlbum: (id: number, patch: Partial<AlbumInput>) =>
    request<AlbumDto>(`/admin/albums/${id}`, {
      method: 'PUT',
      body: JSON.stringify(patch),
    }),

  deleteAlbum: (id: number) => request<void>(`/admin/albums/${id}`, { method: 'DELETE' }),

  listPhotos: (albumId: number) => request<{ photos: PhotoDto[] }>(`/admin/albums/${albumId}/photos`),

  addPhoto: (albumId: number, input: AddPhotoInput) =>
    request<PhotoDto>(`/admin/albums/${albumId}/photos`, {
      method: 'POST',
      body: JSON.stringify(input),
    }),

  updatePhoto: (id: number, patch: PhotoPatch) =>
    request<PhotoDto>(`/admin/photos/${id}`, {
      method: 'PUT',
      body: JSON.stringify(patch),
    }),

  deletePhoto: (id: number) => request<void>(`/admin/photos/${id}`, { method: 'DELETE' }),

  setAlbumCover: (albumId: number, photo_id: number) =>
    request<{ ok: boolean }>(`/admin/albums/${albumId}/cover`, {
      method: 'POST',
      body: JSON.stringify({ photo_id }),
    }),

  /* 评论 */
  listComments: (status?: string, before?: number, q?: string) =>
    request<{ comments: CommentDto[]; next_cursor?: number | null }>(`/admin/comments${qs({ status, before, q })}`),

  approveComment: (id: number) => request<{ ok: boolean }>(`/admin/comments/${id}/approve`, { method: 'POST' }),

  rejectComment: (id: number) => request<{ ok: boolean }>(`/admin/comments/${id}/reject`, { method: 'POST' }),

  spamComment: (id: number) => request<{ ok: boolean }>(`/admin/comments/${id}/spam`, { method: 'POST' }),

  batchComments: (ids: number[], action: CommentAction) =>
    request<{ ok: boolean }>('/admin/comments/batch', {
      method: 'POST',
      body: JSON.stringify({ ids, action }),
    }),

  /* 设置 */
  getSettings: async (): Promise<Record<string, string>> => {
    const data = await request<Record<string, string> | { settings: Record<string, string> }>('/admin/settings');
    if (data && typeof data === 'object' && 'settings' in data && typeof data.settings === 'object') {
      return data.settings as Record<string, string>;
    }
    return (data ?? {}) as Record<string, string>;
  },

  saveSettings: (settings: Record<string, string>) =>
    request<{ ok: boolean }>('/admin/settings', {
      method: 'PUT',
      body: JSON.stringify(settings),
    }),

  /* 对象存储 */
  getStorage: () => request<StorageConfigDto>('/admin/storage'),

  saveStorage: (input: StorageConfigInput) =>
    request<StorageConfigDto>('/admin/storage', {
      method: 'PUT',
      body: JSON.stringify(input),
    }),

  /* 构建 */
  triggerBuild: () => request<BuildResult>('/admin/build', { method: 'POST' }),

  listBuilds: () => request<BuildHistory>('/admin/builds'),
};
