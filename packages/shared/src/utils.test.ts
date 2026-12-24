import { describe, expect, it } from 'vitest';
import {
  calculateCostUsd,
  estimateTokens,
  firstNonEmpty,
  formatBytes,
  isRecord,
  joinUrl,
  maskSecret,
  normalizeBaseUrl,
  parseJsonValue,
  slugify,
  truncateText,
} from './utils';

describe('shared utils', () => {
  it('estimates tokens differently for ASCII and non-ASCII text', () => {
    expect(estimateTokens('')).toBe(0);
    expect(estimateTokens('hello')).toBe(2);
    expect(estimateTokens('あいうえお')).toBe(3);
  });

  it('calculates cost from token counts and prices', () => {
    expect(calculateCostUsd(1_000_000, 1_000_000, 2, 8)).toBe(10);
    expect(calculateCostUsd(250_000, 100_000, 0.5, 2)).toBeCloseTo(0.325, 10);
    expect(calculateCostUsd(-5, -5, 2, 8)).toBe(0);
    expect(calculateCostUsd(100, 50, 0, 0)).toBe(0);
  });

  it('formats byte counts', () => {
    expect(formatBytes(0)).toBe('0 B');
    expect(formatBytes(1536)).toBe('1.5 KB');
    expect(formatBytes(10 * 1024)).toBe('10 KB');
  });

  it('slugifies names and falls back for empty names', () => {
    expect(slugify('My ToDo App!')).toBe('my-todo-app');
    expect(slugify('   ')).toMatch(/^project-/);
  });

  it('normalizes and joins base URLs', () => {
    expect(normalizeBaseUrl(' https://api.example.com/v1/// ')).toBe(
      'https://api.example.com/v1',
    );
    expect(joinUrl('https://api.example.com/v1/', '/models')).toBe(
      'https://api.example.com/v1/models',
    );
  });

  it('masks secrets and picks the first non-empty value', () => {
    expect(maskSecret('1234')).toBe('••••••••1234');
    expect(maskSecret(null)).toBe('');
    expect(firstNonEmpty(null, undefined, '', 'x', 'y')).toBe('x');
    expect(firstNonEmpty(null, undefined)).toBeUndefined();
  });

  it('parses JSON values without throwing', () => {
    expect(parseJsonValue('{"ok":true}', {})).toEqual({ ok: true });
    expect(parseJsonValue('not json', ['fallback'])).toEqual(['fallback']);
    expect(parseJsonValue(null, 5)).toBe(5);
    expect(isRecord({})).toBe(true);
    expect(isRecord([])).toBe(false);
    expect(isRecord(null)).toBe(false);
  });

  it('truncates long text to the requested limit', () => {
    const text = 'a'.repeat(200);
    const output = truncateText(text, 100);
    expect(output.length).toBeLessThanOrEqual(100);
    expect(output).toContain('[truncated]');
    expect(truncateText('short', 100)).toBe('short');
  });
});
