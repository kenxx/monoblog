import type { ContentPost } from '../lib/content';
import { formatDate } from '../lib/date';

/** 标签和分类详情共用文章行，保留日期与链接的阅读顺序。 */
export function PostListRow({ post }: { post: ContentPost }) {
  return (
    <li className="flex items-baseline gap-3">
      <time dateTime={post.publishedAt ?? ''} className="shrink-0 text-sm reader-meta">
        {formatDate(post.publishedAt)}
      </time>
      <a href={`/posts/${encodeURIComponent(post.slug)}/`} className="font-medium reader-link">
        {post.title}
      </a>
    </li>
  );
}
