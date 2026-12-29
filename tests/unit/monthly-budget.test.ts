import { afterEach, describe, expect, it } from 'vitest';
import {
  openDatabase,
  usageRecords as usageTable,
  type DatabaseHandle,
} from '../../packages/database/src/index';
import { settingsUpdateSchema } from '../../packages/shared/src/schemas';
import { getSettings, updateSettings } from '../../apps/api/src/services/settings';
import { UsageService } from '../../apps/api/src/services/usage';
import {
  evaluateMonthlyBudget,
  formatBudgetPercent,
} from '../../apps/web/src/lib/monthly-budget';

let handle: DatabaseHandle | null = null;

afterEach(() => {
  handle?.close();
  handle = null;
});

describe('monthly usage budget', () => {
  it('evaluates warning at 80% and limit at 100%', () => {
    expect(evaluateMonthlyBudget(1, null)).toBeNull();
    expect(evaluateMonthlyBudget(0, 10)).toMatchObject({
      costUsd: 0,
      budgetUsd: 10,
      percent: 0,
      level: 'ok',
    });
    expect(evaluateMonthlyBudget(7.99, 10)?.level).toBe('ok');
    expect(evaluateMonthlyBudget(8, 10)?.level).toBe('warning');
    expect(evaluateMonthlyBudget(9.99, 10)?.level).toBe('warning');
    expect(evaluateMonthlyBudget(10, 10)?.level).toBe('limit');
    expect(evaluateMonthlyBudget(12, 10)?.level).toBe('limit');
    expect(evaluateMonthlyBudget(0.01, 0)).toMatchObject({
      level: 'limit',
      percent: 100,
    });
    expect(evaluateMonthlyBudget(0, 0)?.level).toBe('ok');
    expect(formatBudgetPercent(0)).toBe('0%');
    expect(formatBudgetPercent(80)).toBe('80%');
    expect(formatBudgetPercent(83.33)).toBe('83.3%');
    expect(formatBudgetPercent(125)).toBe('125%');
  });

  it('validates and persists the monthly cost budget setting', () => {
    expect(
      settingsUpdateSchema.safeParse({ monthlyCostBudgetUsd: 0 }).success,
    ).toBe(true);
    expect(
      settingsUpdateSchema.safeParse({ monthlyCostBudgetUsd: 1_000_000 }).success,
    ).toBe(true);
    expect(
      settingsUpdateSchema.safeParse({ monthlyCostBudgetUsd: -0.01 }).success,
    ).toBe(false);
    expect(
      settingsUpdateSchema.safeParse({ monthlyCostBudgetUsd: 1_000_001 }).success,
    ).toBe(false);
    expect(
      settingsUpdateSchema.safeParse({ monthlyCostBudgetUsd: null }).success,
    ).toBe(true);

    handle = openDatabase(':memory:');
    expect(getSettings(handle.db).monthlyCostBudgetUsd).toBeNull();
    const saved = updateSettings(handle.db, { monthlyCostBudgetUsd: 25.5 });
    expect(saved.monthlyCostBudgetUsd).toBe(25.5);
    expect(getSettings(handle.db).monthlyCostBudgetUsd).toBe(25.5);
    const cleared = updateSettings(handle.db, { monthlyCostBudgetUsd: null });
    expect(cleared.monthlyCostBudgetUsd).toBeNull();
    expect(getSettings(handle.db).monthlyCostBudgetUsd).toBeNull();
  });

  it('sums current month usage costs including estimated records', () => {
    handle = openDatabase(':memory:');
    const now = Date.now();
    const oldTimestamp = now - 45 * 86_400_000;
    const insertUsage = (input: {
      id: string;
      costUsd: number;
      estimated: boolean;
      createdAt: number;
    }) => {
      handle!.db
        .insert(usageTable)
        .values({
          id: input.id,
          chatId: null,
          projectId: null,
          agentRunId: null,
          providerId: null,
          modelDbId: null,
          providerName: 'test-provider',
          modelName: 'test-model',
          inputTokens: 0,
          outputTokens: 0,
          cachedTokens: 0,
          costUsd: input.costUsd,
          estimated: input.estimated,
          durationMs: 0,
          ttftMs: null,
          generationMs: null,
          tokensPerSec: null,
          status: 'success',
          errorCode: null,
          createdAt: input.createdAt,
        })
        .run();
    };
    insertUsage({ id: 'u1', costUsd: 1.25, estimated: true, createdAt: now });
    insertUsage({ id: 'u2', costUsd: 0.5, estimated: false, createdAt: now });
    insertUsage({ id: 'u-old', costUsd: 10, estimated: false, createdAt: oldTimestamp });

    const service = new UsageService(handle.db);
    const monthly = service.monthlyUsage();
    expect(monthly.costUsd).toBe(1.75);
    expect(monthly.requests).toBe(2);
    expect(monthly.estimatedRequests).toBe(1);
    expect(monthly.monthStart).toBeLessThanOrEqual(now);
    const monthStart = new Date(monthly.monthStart);
    expect(monthStart.getUTCDate()).toBe(1);
    expect(monthStart.getUTCHours()).toBe(0);
  });
});
