import type { EditorAction } from './commands';

export function sourceAction(
  value: string,
  start: number,
  end: number,
  action: EditorAction,
): { value: string; start: number; end: number } | null {
  const selected = value.slice(start, end);
  const wrappers: Partial<Record<EditorAction, [string, string, string]>> = {
    bold: ['**', '**', '加粗文字'],
    italic: ['*', '*', '斜体文字'],
    strike: ['~~', '~~', '删除线'],
    highlight: ['==', '==', '高亮文字'],
    code: ['\n```\n', '\n```\n', '代码'],
    table: ['\n', '\n', '| 标题 | 标题 |\n| --- | --- |\n| 内容 | 内容 |'],
    rule: ['\n---\n', '', ''],
  };
  const wrap = wrappers[action];
  if (wrap) {
    const middle = selected || wrap[2];
    const text = wrap[0] + middle + wrap[1];
    return {
      value: value.slice(0, start) + text + value.slice(end),
      start: start + wrap[0].length,
      end: start + wrap[0].length + middle.length,
    };
  }
  const prefixes: Partial<Record<EditorAction, string>> = {
    heading: '## ',
    quote: '> ',
    bullet: '- ',
    ordered: '1. ',
    task: '- [ ] ',
  };
  const prefix = prefixes[action];
  if (!prefix) return null;
  const lineStart = value.lastIndexOf('\n', start - 1) + 1;
  const lineEndIndex = value.indexOf('\n', end);
  const lineEnd = lineEndIndex === -1 ? value.length : lineEndIndex;
  const region = value
    .slice(lineStart, lineEnd)
    .split('\n')
    .map((line) => prefix + line)
    .join('\n');
  return {
    value: value.slice(0, lineStart) + region + value.slice(lineEnd),
    start: lineStart,
    end: lineStart + region.length,
  };
}

export function indentSource(value: string, start: number, end: number, unindent: boolean) {
  if (!unindent && start === end)
    return { value: value.slice(0, start) + '  ' + value.slice(end), start: start + 2, end: start + 2 };
  const lineStart = value.lastIndexOf('\n', start - 1) + 1;
  const selectionEnd = end > start && value[end - 1] === '\n' ? end - 1 : end;
  const newline = value.indexOf('\n', selectionEnd);
  const lineEnd = newline === -1 ? value.length : newline;
  const lines = value.slice(lineStart, lineEnd).split('\n');
  const removed = lines.map((line) => (unindent ? (line.match(/^(?: {1,2}|\t)/)?.[0].length ?? 0) : 0));
  const region = lines.map((line, i) => (unindent ? line.slice(removed[i]) : '  ' + line)).join('\n');
  const nextStart = unindent ? Math.max(lineStart, start - removed[0]) : start + 2;
  const nextEnd = unindent ? Math.max(nextStart, end - removed.reduce((sum, n) => sum + n, 0)) : end + 2 * lines.length;
  return { value: value.slice(0, lineStart) + region + value.slice(lineEnd), start: nextStart, end: nextEnd };
}

export function markdownImage(url: string, alt: string): string {
  const safeAlt = alt
    .replace(/\\/g, '\\\\')
    .replace(/[[\]]/g, '\\$&')
    .replace(/[\r\n]/g, ' ');
  return `\n![${safeAlt}](<${url.replace(/[<>\s]/g, (char) => encodeURIComponent(char))}>)\n`;
}
