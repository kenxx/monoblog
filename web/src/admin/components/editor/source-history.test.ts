import { describe, expect, it } from 'vitest';
import { SourceHistory } from './source-history';

describe('source edit history', () => {
  it('rebase keeps newest external metadata during undo and redo', () => {
    const history = new SourceHistory();
    const prefix = '<metadata>\ntitle: old\n</metadata>\n';
    const nextPrefix = '<metadata>\ntitle: newest title\n</metadata>\n';
    history.record(
      { value: prefix + 'old body', start: prefix.length, end: prefix.length },
      { value: prefix + 'new body', start: prefix.length + 8, end: prefix.length + 8 },
    );
    history.external(prefix + 'new body', nextPrefix + 'new body');
    const undone = history.undo({ value: nextPrefix + 'new body', start: 0, end: 0 });
    expect(undone?.value).toBe(nextPrefix + 'old body');
    expect(undone?.start).toBe(nextPrefix.length);
    expect(history.redo(undone!)?.value).toBe(nextPrefix + 'new body');
  });

  it('a body replacement and invalid metadata history clear old snapshots', () => {
    const history = new SourceHistory();
    history.record({ value: 'old', start: 0, end: 0 }, { value: 'edit', start: 4, end: 4 });
    history.external('edit', 'replacement');
    expect(history.canUndo).toBe(false);
    history.record(
      { value: '<metadata>\ninvalid: [\n</metadata>\nbody', start: 0, end: 0 },
      { value: '<metadata>\ntitle: old\n</metadata>\nbody', start: 0, end: 0 },
    );
    history.external('<metadata>\ntitle: old\n</metadata>\nbody', '<metadata>\ntitle: new\n</metadata>\nbody');
    expect(history.canUndo).toBe(false);
  });
});
