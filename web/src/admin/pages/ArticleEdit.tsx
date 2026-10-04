import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router';
import { ApiError, adminApi } from '../api/client';
import type { PostDto } from '../api/client';

/**
 * 文章编辑页占位。第 1 步只验证路由与取数；
 * Markdown 编辑器（实时预览、自动保存、粘贴上传）是第 2 步的事。
 */
export function ArticleEditPage() {
  const { id } = useParams();
  const isNew = id === 'new' || id === undefined;
  const [post, setPost] = useState<PostDto | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    if (isNew) return;
    const numId = Number(id);
    if (!Number.isInteger(numId)) {
      setError('无效的文章 id');
      return;
    }
    adminApi
      .getPost(numId)
      .then(setPost)
      .catch((err) => {
        setError(
          err instanceof ApiError && err.status === 404
            ? '文章不存在'
            : err instanceof Error
              ? err.message
              : '加载失败',
        );
      });
  }, [id, isNew]);

  return (
    <div>
      <Link to="/articles" className="text-sm text-neutral-500 hover:underline">
        ← 返回列表
      </Link>
      <h1 className="mb-4 mt-2 text-xl font-bold">
        {isNew ? '新建文章' : `编辑文章${post ? `：${post.title}` : ''}`}
      </h1>
      {error && <p className="text-sm text-red-600">{error}</p>}
      <div className="rounded border border-dashed border-neutral-300 bg-white p-6 text-sm text-neutral-500">
        编辑器（Markdown 实时预览、粘贴上传、自动保存）是第 2 步的内容，
        这里先占位。API client 已备好（adminApi.getPost 可取数）。
      </div>
    </div>
  );
}
