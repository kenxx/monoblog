import { readMetadata } from '../../../lib/markdown-metadata';

export interface SourceSnapshot {
  value: string;
  start: number;
  end: number;
}

/** Source edits have their own bounded history, independent of PM transactions. */
export class SourceHistory {
  private past: SourceSnapshot[] = [];
  private future: SourceSnapshot[] = [];
  private lastInputAt = 0;
  private groupAfter: SourceSnapshot | null = null;

  get canUndo() {
    return this.past.length > 0;
  }
  get canRedo() {
    return this.future.length > 0;
  }

  record(before: SourceSnapshot, after: SourceSnapshot, typing = false) {
    if (before.value === after.value) return;
    const now = Date.now();
    const grouped =
      typing &&
      this.groupAfter?.value === before.value &&
      before.start === before.end &&
      this.groupAfter.end === before.start &&
      now - this.lastInputAt < 700;
    if (!grouped) {
      this.past.push(before);
      if (this.past.length > 100) this.past.shift();
    }
    this.future = [];
    this.lastInputAt = typing ? now : 0;
    this.groupAfter = typing ? after : null;
  }

  undo(current: SourceSnapshot): SourceSnapshot | null {
    const previous = this.past.pop();
    if (!previous) return null;
    this.future.push(current);
    this.breakGroup();
    return previous;
  }

  redo(current: SourceSnapshot): SourceSnapshot | null {
    const next = this.future.pop();
    if (!next) return null;
    this.past.push(current);
    this.breakGroup();
    return next;
  }

  clear() {
    this.past = [];
    this.future = [];
    this.breakGroup();
  }

  /** Sidebar/slug synchronization may change the header while body is unchanged. */
  external(previous: string, next: string) {
    const before = readMetadata(previous);
    const after = readMetadata(next);
    if (before.error || after.error || before.body !== after.body) {
      this.clear();
      return;
    }
    const entries = [...this.past, ...this.future];
    if (entries.some((entry) => readMetadata(entry.value).error)) {
      this.clear();
      return;
    }
    const rebase = (entry: SourceSnapshot) => {
      const metadata = readMetadata(entry.value);
      const delta = after.prefix.length - metadata.prefix.length;
      return {
        value: after.prefix + metadata.body,
        start: Math.max(after.prefix.length, entry.start + delta),
        end: Math.max(after.prefix.length, entry.end + delta),
      };
    };
    this.past = this.past.map(rebase);
    this.future = this.future.map(rebase);
    this.breakGroup();
  }

  private breakGroup() {
    this.groupAfter = null;
    this.lastInputAt = 0;
  }
}
