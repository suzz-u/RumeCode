import { describe, expect, it } from 'vitest';
import { buildPreviewDiff } from '../../apps/web/src/lib/text-diff';

describe('apply code diff preview', () => {
  it('shows whole added lines for a new file', () => {
    const result = buildPreviewDiff('', 'const a = 1;\nconst b = 2;');
    expect(result.additions).toBe(2);
    expect(result.deletions).toBe(0);
    expect(result.lines).toEqual([
      { kind: 'add', text: 'const a = 1;' },
      { kind: 'add', text: 'const b = 2;' },
    ]);
  });

  it('marks replaced lines and keeps nearby context', () => {
    const before = ['line 1', 'line 2', 'line 3', 'line 4', 'line 5'].join('\n');
    const after = ['line 1', 'line 2', 'changed', 'line 4', 'line 5'].join('\n');
    const result = buildPreviewDiff(before, after);
    expect(result.additions).toBe(1);
    expect(result.deletions).toBe(1);
    expect(result.lines).toContainEqual({ kind: 'del', text: 'line 3' });
    expect(result.lines).toContainEqual({ kind: 'add', text: 'changed' });
    expect(result.lines).toContainEqual({ kind: 'same', text: 'line 2' });
  });

  it('reports no diff for identical content', () => {
    const result = buildPreviewDiff('same\ncontent', 'same\ncontent');
    expect(result).toEqual({
      lines: [],
      additions: 0,
      deletions: 0,
      truncated: false,
    });
  });

  it('compresses long unchanged sections into a gap', () => {
    const before = Array.from({ length: 30 }, (_, index) => `line ${index}`).join('\n');
    const after = before.replace('line 0', 'changed 0').replace('line 29', 'changed 29');
    const result = buildPreviewDiff(before, after);
    expect(result.lines.some((line) => line.kind === 'gap')).toBe(true);
    expect(result.additions).toBe(2);
    expect(result.deletions).toBe(2);
  });
});
