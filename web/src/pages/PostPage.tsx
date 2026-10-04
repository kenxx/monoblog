import { Layout } from '../components/Layout';
import type { ContentPost } from '../lib/content';

export function PostPage({ post, bodyHtml }: { post: ContentPost; bodyHtml: string }) {
  const date = post.publishedAt ? post.publishedAt.slice(0, 10) : '';
  return (
    <Layout>
      <article>
        <h1 className="text-3xl font-bold tracking-tight">{post.title}</h1>
        <div className="mt-2 text-sm text-neutral-500">
          <time dateTime={post.publishedAt ?? ''}>{date}</time>
          {post.category && <span> · {post.category.name}</span>}
          {post.tags.length > 0 && <span> · {post.tags.map((t) => t.name).join('、')}</span>}
        </div>
        {/* bodyHtml 来自构建时 markdown.ts 的 remark/rehype 管线 */}
        <div
          className="prose prose-neutral mt-6 max-w-none dark:prose-invert"
          dangerouslySetInnerHTML={{ __html: bodyHtml }}
        />
      </article>
    </Layout>
  );
}
