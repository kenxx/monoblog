import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { ApiError, adminApi } from '../api/client';
import type { PostDto } from '../api/client';

export function ArticleListPage() {
  const [posts, setPosts] = useState<PostDto[]>([]);
  const [total, setTotal] = useState(0);
  const [error, setError] = useState('');

  useEffect(() => {
    adminApi
      .listPosts({ limit: 50 })
      .then((page) => {
        setPosts(page.posts);
        setTotal(page.total);
      })
      .catch((err) => {
        if (err instanceof ApiError && err.status === 401) {
          setError('未登录，请先登录。');
        } else {
          setError(err instanceof Error ? err.message : '加载失败');
        }
      });
  }, []);

  return (
    <div>
      <div className="mb-4 flex items-center justify-between">
        <h1 className="text-xl font-bold">文章（{total}）</h1>
        <Link
          to="/articles/new"
          className="rounded bg-neutral-900 px-3 py-1.5 text-sm text-white"
        >
          新建
        </Link>
      </div>
      {error && <p className="text-sm text-red-600">{error}</p>}
      <ul className="divide-y divide-neutral-200 rounded border border-neutral-200 bg-white">
        {posts.map((p) => (
          <li key={p.id} className="flex items-center justify-between px-4 py-3">
            <div className="min-w-0">
              <Link
                to={`/articles/${p.id}`}
                className="truncate font-medium hover:underline"
              >
                {p.title}
              </Link>
              <div className="text-xs text-neutral-500">
                {p.slug} · {p.status}
              </div>
            </div>
            <span className="shrink-0 rounded bg-neutral-100 px-2 py-0.5 text-xs text-neutral-600">
              {p.status === 'published' ? '已发布' : '草稿'}
            </span>
          </li>
        ))}
        {posts.length === 0 && !error && (
          <li className="px-4 py-6 text-center text-sm text-neutral-500">暂无文章</li>
        )}
      </ul>
    </div>
  );
}
