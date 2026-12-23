import type { ReactNode } from 'react';

export function ReaderHeading({
  label,
  title,
  description,
}: {
  label: ReactNode;
  title: string;
  description?: string | null;
}) {
  return (
    <header className="reader-heading">
      <p className="reader-heading-label">{label}</p>
      <h1 className="reader-title">{title}</h1>
      {description && <p className="reader-summary">{description}</p>}
    </header>
  );
}
