export interface InlineSyntaxRange {
  from: number;
  to: number;
}

/** The entire unfinished code run is opaque, including shorter ticks within it. */
export function unfinishedCodeRanges(
  source: string,
  protectedRanges: readonly InlineSyntaxRange[] = [],
): InlineSyntaxRange[] {
  let opening: { from: number; size: number } | null = null;
  for (const match of source.matchAll(/`+/g)) {
    let slashes = 0;
    for (let pos = match.index - 1; pos >= 0 && source[pos] === '\\'; pos--) slashes++;
    if (slashes % 2 || protectedRanges.some((range) => range.from <= match.index && range.to > match.index)) continue;
    if (!opening) opening = { from: match.index, size: match[0].length };
    else if (opening.size === match[0].length) opening = null;
  }
  return opening ? [{ from: opening.from, to: source.length }] : [];
}
