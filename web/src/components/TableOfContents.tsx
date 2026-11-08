import type { RenderedMarkdown } from '../lib/markdown';

export function TableOfContents({ headings, label }: { headings: RenderedMarkdown['toc']; label: string }) {
  if (headings.length === 0) return null;
  return (
    <nav className="toc mt-6" aria-label={label}>
      <p className="toc-title">目录</p>
      <ul>
        {headings.map((heading) => (
          <li key={heading.id} className={`toc-level-${heading.level}`}>
            <a href={`#${encodeURIComponent(heading.id)}`}>{heading.text}</a>
          </li>
        ))}
      </ul>
    </nav>
  );
}
