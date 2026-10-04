import { Layout } from '../components/Layout';
import type { ContentPost } from '../lib/content';

function formatDate(iso: string | null): string {
  return iso ? iso.slice(0, 10) : '';
}

export function HomePage({ posts }: { posts: ContentPost[] }) {
  return (
    <Layout>
      <h1 className="mb-6 text-2xl font-bold tracking-tight">文章</h1>
      {posts.length === 0 ? (
        <p className="text-neutral-500">还没有发布文章。</p>
      ) : (
        <ul className="space-y-6">
          {posts.map((p) => (
            <li key={p.id}>
              <a
                href={`/posts/${p.slug}/`}
                className="text-lg font-semibold text-sky-700 hover:underline dark:text-sky-400"
              >
                {p.title}
              </a>
              <div className="mt-1 text-sm text-neutral-500">
                <time dateTime={p.publishedAt ?? ''}>{formatDate(p.publishedAt)}</time>
                {p.category && <span> · {p.category.name}</span>}
              </div>
              {p.summary && (
                <p className="mt-1 text-neutral-600 dark:text-neutral-400">{p.summary}</p>
              )}
            </li>
          ))}
        </ul>
      )}
    </Layout>
  );
}
