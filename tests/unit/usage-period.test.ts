import { afterEach, describe, expect, it } from 'vitest';
import {
  openDatabase,
  usageRecords as usageTable,
  type DatabaseHandle,
} from '../../packages/database/src/index';
import { updateSettings } from '../../apps/api/src/services/settings';
import {
  UsageService,
  parseUsageOffset,
} from '../../apps/api/src/services/usage';

let handle: DatabaseHandle | null = null;
const DAY_MS = 86_400_000;

afterEach(() => {
  handle?.close();
  handle = null;
});

function insertUsage(id: string, createdAt: number): void {
  handle!.db
    .insert(usageTable)
    .values({
      id,
      chatId: null,
      projectId: null,
      agentRunId: null,
      providerId: null,
      modelDbId: null,
      providerName: 'test-provider',
      modelName: 'test-model',
      inputTokens: 10,
      outputTokens: 5,
      cachedTokens: 0,
      costUsd: 0.01,
      estimated: false,
      durationMs: 100,
      ttftMs: null,
      generationMs: null,
      tokensPerSec: null,
      status: 'success',
      errorCode: null,
      createdAt,
    })
    .run();
}

describe('usage dashboard period navigation', () => {
  it('parses offsets safely, clamping invalid values to the current period', () => {
    expect(parseUsageOffset(undefined)).toBe(0);
    expect(parseUsageOffset('')).toBe(0);
    expect(parseUsageOffset('0')).toBe(0);
    expect(parseUsageOffset('-3')).toBe(0);
    expect(parseUsageOffset('abc')).toBe(0);
    expect(parseUsageOffset('2')).toBe(2);
    expect(parseUsageOffset('2.9')).toBe(2);
    expect(parseUsageOffset('999999999')).toBe(100_000);
  });

  it('filters records by configured-timezone period and reports the window', () => {
    handle = openDatabase(':memory:');
    updateSettings(handle.db, { timezone: 'UTC' });
    const now = Date.now();
    insertUsage('recent', now - 3 * DAY_MS);
    insertUsage('previous', now - 10 * DAY_MS);

    const service = new UsageService(handle.db);

    const current = service.dashboard('7d', {}, 0);
    expect(current.offset).toBe(0);
    expect(current.canGoNext).toBe(false);
    expect(current.periodStart).not.toBeNull();
    expect(current.periodEnd).not.toBeNull();
    expect((current.periodEnd as number) - (current.periodStart as number)).toBe(
      6 * DAY_MS,
    );
    expect(current.totals.requests).toBe(1);
    expect(current.recent.map((record) => record.id)).toEqual(['recent']);
    expect(current.daily).toHaveLength(7);

    const previous = service.dashboard('7d', {}, 1);
    expect(previous.offset).toBe(1);
    expect(previous.canGoNext).toBe(true);
    expect((previous.periodEnd as number) - (previous.periodStart as number)).toBe(
      6 * DAY_MS,
    );
    expect(previous.periodEnd).toBe(current.periodStart - DAY_MS);
    expect(previous.totals.requests).toBe(1);
    expect(previous.recent.map((record) => record.id)).toEqual(['previous']);
    expect(service.records('7d', {}, 1).map((record) => record.id)).toEqual([
      'previous',
    ]);

    const empty = service.dashboard('7d', {}, 2);
    expect(empty.offset).toBe(2);
    expect(empty.totals.requests).toBe(0);
    expect(empty.daily).toHaveLength(7);
    expect(service.records('7d', {}, 2)).toEqual([]);
  });

  it('handles today periods and ignores offsets for all time', () => {
    handle = openDatabase(':memory:');
    updateSettings(handle.db, { timezone: 'UTC' });
    const now = Date.now();
    const service = new UsageService(handle.db);

    const today = service.dashboard('today', {}, 0);
    expect(today.periodStart).toBe(today.periodEnd);
    expect(today.periodStart).toBeLessThanOrEqual(now);
    expect(today.canGoNext).toBe(false);

    const yesterday = service.dashboard('today', {}, 1);
    expect(yesterday.canGoNext).toBe(true);
    expect(yesterday.totals.requests).toBe(0);

    insertUsage('old', now - 400 * DAY_MS);
    const allCurrent = service.dashboard('all', {}, 0);
    const allOffset = service.dashboard('all', {}, 5);
    expect(allCurrent.periodStart).toBeNull();
    expect(allCurrent.periodEnd).toBeNull();
    expect(allCurrent.canGoNext).toBe(false);
    expect(allOffset.offset).toBe(0);
    expect(allOffset.totals.requests).toBe(1);
    expect(service.records('all', {}, 5)).toHaveLength(1);
  });
});
