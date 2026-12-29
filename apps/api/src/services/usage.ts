import { and, desc, eq, gte, lt } from 'drizzle-orm';
import type {
  ChatUsageSummary,
  MonthlyUsageDto,
  PermissionMap,
  UsageBreakdown,
  UsageBucket,
  UsageDashboardDto,
  UsageRange,
  UsageRecordDto,
  UsageTotals,
} from '@rumecode/shared';
import {
  models as modelsTable,
  projects as projectsTable,
  providers as providersTable,
  usageRecords as usageTable,
  type RumeDatabase,
} from '@rumecode/database';
import { getSettings } from './settings';

type UsageRow = typeof usageTable.$inferSelect;

export interface UsageFilters {
  projectId?: string;
  providerId?: string;
  modelId?: string;
}

interface ZonedParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

function zonedParts(date: Date, timeZone: string): ZonedParts {
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  });
  const values: Record<string, string> = {};
  for (const part of formatter.formatToParts(date)) {
    if (part.type !== 'literal') values[part.type] = part.value;
  }
  return {
    year: Number(values.year),
    month: Number(values.month),
    day: Number(values.day),
    hour: Number(values.hour),
    minute: Number(values.minute),
    second: Number(values.second),
  };
}

function zonedTimeToUtc(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  second: number,
  timeZone: string,
): Date {
  const targetAsUtc = Date.UTC(year, month - 1, day, hour, minute, second);
  let guess = targetAsUtc;
  for (let iteration = 0; iteration < 3; iteration += 1) {
    const parts = zonedParts(new Date(guess), timeZone);
    const renderedAsUtc = Date.UTC(
      parts.year,
      parts.month - 1,
      parts.day,
      parts.hour,
      parts.minute,
      parts.second,
    );
    const offset = renderedAsUtc - guess;
    guess = targetAsUtc - offset;
  }
  return new Date(guess);
}

function dateKeyForDate(date: Date, timeZone: string): string {
  const parts = zonedParts(date, timeZone);
  return `${parts.year}-${String(parts.month).padStart(2, '0')}-${String(parts.day).padStart(2, '0')}`;
}

function startOfLocalDay(timeZone: string, daysBack: number): Date {
  const now = new Date();
  const parts = zonedParts(now, timeZone);
  const shifted = new Date(Date.UTC(parts.year, parts.month - 1, parts.day) - daysBack * 86_400_000);
  return zonedTimeToUtc(
    shifted.getUTCFullYear(),
    shifted.getUTCMonth() + 1,
    shifted.getUTCDate(),
    0,
    0,
    0,
    timeZone,
  );
}

function startOfLocalMonth(timeZone: string): Date {
  const now = new Date();
  const parts = zonedParts(now, timeZone);
  return zonedTimeToUtc(parts.year, parts.month, 1, 0, 0, 0, timeZone);
}

export function rangeSince(range: UsageRange, timeZone: string): Date | null {
  switch (range) {
    case 'today':
      return startOfLocalDay(timeZone, 0);
    case '7d':
      return startOfLocalDay(timeZone, 6);
    case '30d':
      return startOfLocalDay(timeZone, 29);
    case 'all':
      return null;
  }
}

function rangeDays(range: UsageRange): number | null {
  if (range === 'today') return 1;
  if (range === '7d') return 7;
  if (range === '30d') return 30;
  return null;
}

export function parseUsageRange(value: string | undefined): UsageRange {
  if (value === 'today' || value === '7d' || value === '30d' || value === 'all') return value;
  return '30d';
}

export function parseUsageOffset(value: string | undefined): number {
  if (!value) return 0;
  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed) || parsed <= 0) return 0;
  return Math.min(parsed, 100_000);
}

interface UsageWindow {
  offset: number;
  days: number | null;
  start: Date | null;
  endExclusive: Date | null;
  periodStart: Date | null;
  periodEnd: Date | null;
  canGoNext: boolean;
}

function resolveUsageWindow(
  range: UsageRange,
  timeZone: string,
  offset: number,
): UsageWindow {
  const days = rangeDays(range);
  if (days === null) {
    return {
      offset: 0,
      days: null,
      start: null,
      endExclusive: null,
      periodStart: null,
      periodEnd: null,
      canGoNext: false,
    };
  }
  const normalizedOffset = Math.max(0, Math.floor(offset));
  const start = startOfLocalDay(timeZone, days - 1 + normalizedOffset * days);
  const endExclusive = startOfLocalDay(timeZone, normalizedOffset * days - 1);
  const periodEnd = startOfLocalDay(timeZone, normalizedOffset * days);
  return {
    offset: normalizedOffset,
    days,
    start,
    endExclusive,
    periodStart: start,
    periodEnd,
    canGoNext: normalizedOffset > 0,
  };
}

function emptyTotals(): UsageTotals {
  return {
    inputTokens: 0,
    outputTokens: 0,
    cachedTokens: 0,
    costUsd: 0,
    requests: 0,
    successes: 0,
    errors: 0,
    successRate: 0,
    errorRate: 0,
    avgDurationMs: null,
    avgTtftMs: null,
    avgTokensPerSec: null,
    maxTokensPerSec: null,
    estimatedRequests: 0,
    measuredRequests: 0,
  };
}

function mapUsageRow(row: UsageRow): UsageRecordDto {
  return {
    id: row.id,
    chatId: row.chatId,
    projectId: row.projectId,
    providerId: row.providerId,
    modelDbId: row.modelDbId,
    providerName: row.providerName,
    modelName: row.modelName,
    inputTokens: row.inputTokens,
    outputTokens: row.outputTokens,
    cachedTokens: row.cachedTokens,
    costUsd: row.costUsd,
    estimated: row.estimated,
    durationMs: row.durationMs,
    ttftMs: row.ttftMs,
    generationMs: row.generationMs,
    tokensPerSec: row.tokensPerSec,
    status: row.status,
    errorCode: row.errorCode,
    createdAt: row.createdAt,
  };
}

export function computeChatUsage(db: RumeDatabase, chatId: string): ChatUsageSummary {
  const rows = db.select().from(usageTable).where(eq(usageTable.chatId, chatId)).all();
  return rows.reduce<ChatUsageSummary>(
    (summary, row) => ({
      inputTokens: summary.inputTokens + row.inputTokens,
      outputTokens: summary.outputTokens + row.outputTokens,
      cachedTokens: summary.cachedTokens + row.cachedTokens,
      costUsd: summary.costUsd + row.costUsd,
      requests: summary.requests + 1,
      estimatedRequests: summary.estimatedRequests + (row.estimated ? 1 : 0),
    }),
    {
      inputTokens: 0,
      outputTokens: 0,
      cachedTokens: 0,
      costUsd: 0,
      requests: 0,
      estimatedRequests: 0,
    },
  );
}

export class UsageService {
  constructor(private readonly db: RumeDatabase) {}

  private queryRows(
    range: UsageRange,
    filters: UsageFilters,
    offset = 0,
  ): { window: UsageWindow; rows: UsageRow[] } {
    const settings = getSettings(this.db);
    const window = resolveUsageWindow(range, settings.timezone, offset);
    const conditions = [];
    if (window.start) conditions.push(gte(usageTable.createdAt, window.start.getTime()));
    if (window.endExclusive) {
      conditions.push(lt(usageTable.createdAt, window.endExclusive.getTime()));
    }
    if (filters.projectId) conditions.push(eq(usageTable.projectId, filters.projectId));
    if (filters.providerId) conditions.push(eq(usageTable.providerId, filters.providerId));
    if (filters.modelId) conditions.push(eq(usageTable.modelDbId, filters.modelId));
    const rows = this.db
      .select()
      .from(usageTable)
      .where(conditions.length > 0 ? and(...conditions) : undefined)
      .orderBy(desc(usageTable.createdAt))
      .all();
    return { window, rows };
  }

  monthlyUsage(): MonthlyUsageDto {
    const settings = getSettings(this.db);
    const since = startOfLocalMonth(settings.timezone);
    const rows = this.db
      .select({ costUsd: usageTable.costUsd, estimated: usageTable.estimated })
      .from(usageTable)
      .where(gte(usageTable.createdAt, since.getTime()))
      .all();
    let costUsd = 0;
    let estimatedRequests = 0;
    for (const row of rows) {
      costUsd += row.costUsd;
      if (row.estimated) estimatedRequests += 1;
    }
    return {
      monthStart: since.getTime(),
      costUsd: Number(costUsd.toFixed(6)),
      requests: rows.length,
      estimatedRequests,
    };
  }

  dashboard(
    range: UsageRange,
    filters: UsageFilters = {},
    offset = 0,
  ): UsageDashboardDto {
    const settings = getSettings(this.db);
    const timeZone = settings.timezone;
    const { window, rows } = this.queryRows(range, filters, offset);
    const totals = emptyTotals();
    let durationSum = 0;
    let ttftSum = 0;
    let ttftCount = 0;
    let speedOutput = 0;
    let speedMs = 0;
    const dailyMap = new Map<string, UsageBucket>();
    const days = window.days;
    if (days !== null) {
      for (let day = days - 1; day >= 0; day -= 1) {
        const start = startOfLocalDay(timeZone, window.offset * days + day);
        const key = dateKeyForDate(start, timeZone);
        dailyMap.set(key, {
          date: key,
          inputTokens: 0,
          outputTokens: 0,
          cachedTokens: 0,
          costUsd: 0,
          requests: 0,
          errors: 0,
        });
      }
    }

    const modelNames = new Map(this.db.select({ id: modelsTable.id, name: modelsTable.displayName }).from(modelsTable).all().map((row) => [row.id, row.name]));
    const providerNames = new Map(this.db.select({ id: providersTable.id, name: providersTable.name }).from(providersTable).all().map((row) => [row.id, row.name]));
    const projectNames = new Map(this.db.select({ id: projectsTable.id, name: projectsTable.name }).from(projectsTable).all().map((row) => [row.id, row.name]));

    const byModel = new Map<string, UsageBreakdown>();
    const byProvider = new Map<string, UsageBreakdown>();
    const byProject = new Map<string, UsageBreakdown>();

    const addBreakdown = (
      map: Map<string, UsageBreakdown>,
      id: string,
      name: string,
      row: UsageRow,
    ): void => {
      const current = map.get(id) ?? {
        id,
        name,
        inputTokens: 0,
        outputTokens: 0,
        cachedTokens: 0,
        costUsd: 0,
        requests: 0,
        errors: 0,
      };
      current.inputTokens += row.inputTokens;
      current.outputTokens += row.outputTokens;
      current.cachedTokens += row.cachedTokens;
      current.costUsd += row.costUsd;
      current.requests += 1;
      current.errors += row.status === 'error' ? 1 : 0;
      map.set(id, current);
    };

    for (const row of rows) {
      totals.inputTokens += row.inputTokens;
      totals.outputTokens += row.outputTokens;
      totals.cachedTokens += row.cachedTokens;
      totals.costUsd += row.costUsd;
      totals.requests += 1;
      totals.successes += row.status === 'success' ? 1 : 0;
      totals.errors += row.status === 'error' ? 1 : 0;
      totals.estimatedRequests += row.estimated ? 1 : 0;
      totals.measuredRequests += row.estimated ? 0 : 1;
      durationSum += row.durationMs;
      if (row.ttftMs !== null) {
        ttftSum += row.ttftMs;
        ttftCount += 1;
      }
      if (row.generationMs !== null && row.generationMs > 0 && row.outputTokens > 0) {
        speedOutput += row.outputTokens;
        speedMs += row.generationMs;
      }
      if (row.tokensPerSec !== null) {
        totals.maxTokensPerSec = Math.max(totals.maxTokensPerSec ?? 0, row.tokensPerSec);
      }
      const key = dateKeyForDate(new Date(row.createdAt), timeZone);
      const bucket = dailyMap.get(key) ?? {
        date: key,
        inputTokens: 0,
        outputTokens: 0,
        cachedTokens: 0,
        costUsd: 0,
        requests: 0,
        errors: 0,
      };
      bucket.inputTokens += row.inputTokens;
      bucket.outputTokens += row.outputTokens;
      bucket.cachedTokens += row.cachedTokens;
      bucket.costUsd += row.costUsd;
      bucket.requests += 1;
      bucket.errors += row.status === 'error' ? 1 : 0;
      dailyMap.set(key, bucket);

      const modelKey = row.modelDbId ?? row.modelName ?? 'unknown';
      addBreakdown(
        byModel,
        modelKey,
        (row.modelDbId ? modelNames.get(row.modelDbId) : undefined) ?? row.modelName ?? 'Unknown',
        row,
      );
      const providerKey = row.providerId ?? row.providerName ?? 'unknown';
      addBreakdown(
        byProvider,
        providerKey,
        (row.providerId ? providerNames.get(row.providerId) : undefined) ?? row.providerName ?? 'Unknown',
        row,
      );
      const projectKey = row.projectId ?? 'none';
      addBreakdown(
        byProject,
        projectKey,
        (row.projectId ? projectNames.get(row.projectId) : undefined) ?? 'No project',
        row,
      );
    }

    totals.costUsd = Number(totals.costUsd.toFixed(6));
    totals.successRate = totals.requests > 0 ? (totals.successes / totals.requests) * 100 : 0;
    totals.errorRate = totals.requests > 0 ? (totals.errors / totals.requests) * 100 : 0;
    totals.avgDurationMs = totals.requests > 0 ? durationSum / totals.requests : null;
    totals.avgTtftMs = ttftCount > 0 ? ttftSum / ttftCount : null;
    totals.avgTokensPerSec = speedMs > 0 ? (speedOutput / speedMs) * 1000 : null;

    const sortBreakdown = (map: Map<string, UsageBreakdown>): UsageBreakdown[] =>
      [...map.values()].sort(
        (left, right) =>
          right.inputTokens + right.outputTokens - (left.inputTokens + left.outputTokens),
      );
    const daily = [...dailyMap.values()].sort((left, right) => left.date.localeCompare(right.date));
    return {
      range,
      offset: window.offset,
      since: window.start?.getTime() ?? null,
      periodStart: window.periodStart?.getTime() ?? null,
      periodEnd: window.periodEnd?.getTime() ?? null,
      canGoNext: window.canGoNext,
      totals,
      daily,
      byModel: sortBreakdown(byModel),
      byProvider: sortBreakdown(byProvider),
      byProject: sortBreakdown(byProject),
      recent: rows.slice(0, 50).map(mapUsageRow),
    };
  }

  records(
    range: UsageRange,
    filters: UsageFilters = {},
    offset = 0,
  ): UsageRecordDto[] {
    return this.queryRows(range, filters, offset).rows.map(mapUsageRow);
  }
}

function csvCell(value: unknown): string {
  const text = value === null || value === undefined ? '' : String(value);
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

export function usageRecordsToCsv(records: UsageRecordDto[]): string {
  const header = [
    'created_at',
    'status',
    'provider',
    'model',
    'project_id',
    'chat_id',
    'input_tokens',
    'output_tokens',
    'cached_tokens',
    'estimated',
    'cost_usd',
    'duration_ms',
    'ttft_ms',
    'generation_ms',
    'tokens_per_sec',
    'error_code',
  ];
  const lines = [header.join(',')];
  for (const record of records) {
    lines.push(
      [
        new Date(record.createdAt).toISOString(),
        record.status,
        record.providerName,
        record.modelName,
        record.projectId ?? '',
        record.chatId ?? '',
        record.inputTokens,
        record.outputTokens,
        record.cachedTokens,
        record.estimated,
        record.costUsd,
        record.durationMs,
        record.ttftMs ?? '',
        record.generationMs ?? '',
        record.tokensPerSec ?? '',
        record.errorCode ?? '',
      ]
        .map(csvCell)
        .join(','),
    );
  }
  return `${lines.join('\n')}\n`;
}
