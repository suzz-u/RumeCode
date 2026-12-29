import { describe, expect, it } from 'vitest';
import { buildCommitMessagePrompt, normalizeCommitMessage } from './context';

describe('commit message prompt', () => {
  it('includes the diff, language and truncation note', () => {
    const prompt = buildCommitMessagePrompt({
      diff: 'diff --git a/a.ts b/a.ts',
      truncated: true,
      language: 'ja',
    });
    expect(prompt.system).toContain('Japanese');
    expect(prompt.user).toContain('truncated');
    expect(prompt.user).toContain('diff --git a/a.ts b/a.ts');
  });

  it('normalizes fenced and verbose provider output', () => {
    expect(normalizeCommitMessage('```\nfeat: add thing\n```')).toBe('feat: add thing');
    expect(normalizeCommitMessage('Commit message: fix: bug\n\n\nDetails')).toBe(
      'fix: bug\n\nDetails',
    );
    expect(normalizeCommitMessage('<think>plan</think>\n\nchore: tidy')).toBe('chore: tidy');
    expect(normalizeCommitMessage('   ')).toBe('');
  });
});
