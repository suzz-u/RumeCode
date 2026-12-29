import { eq } from 'drizzle-orm';
import { DEFAULT_SETTINGS, type Settings } from '@rumecode/shared';
import { settings as settingsTable, type RumeDatabase } from '@rumecode/database';
import { ApiError } from '../lib/errors';

const NULLABLE_NUMBER_SETTINGS = new Set<keyof Settings>([
  'maxTokenBudget',
  'maxCostUsd',
  'monthlyCostBudgetUsd',
]);

function matchesSettingType(key: keyof Settings, value: unknown): boolean {
  const fallback = DEFAULT_SETTINGS[key];
  if (fallback === null) {
    if (value === null) return true;
    if (NULLABLE_NUMBER_SETTINGS.has(key)) {
      return typeof value === 'number' && Number.isFinite(value);
    }
    return typeof value === 'string';
  }
  return typeof value === typeof fallback;
}

export function getSettings(db: RumeDatabase): Settings {
  const rows = db.select().from(settingsTable).all();
  const values = new Map<string, unknown>();
  for (const row of rows) {
    try {
      values.set(row.key, JSON.parse(row.value));
    } catch {
      // Ignore a malformed setting row and use its default.
    }
  }
  const merged: Record<string, unknown> = { ...DEFAULT_SETTINGS };
  for (const key of Object.keys(DEFAULT_SETTINGS) as (keyof Settings)[]) {
    if (!values.has(key)) continue;
    const candidate = values.get(key);
    if (matchesSettingType(key, candidate)) merged[key] = candidate;
  }
  return merged as unknown as Settings;
}

export function updateSettings(db: RumeDatabase, patch: Partial<Settings>): Settings {
  const entries = Object.entries(patch).filter(([, value]) => value !== undefined);
  if (entries.length > 0) {
    db.transaction((tx) => {
      for (const [key, value] of entries) {
        const serialized = JSON.stringify(value);
        tx.insert(settingsTable)
          .values({ key, value: serialized })
          .onConflictDoUpdate({
            target: settingsTable.key,
            set: { value: serialized },
          })
          .run();
      }
    });
  }
  return getSettings(db);
}

export function isValidTimeZone(value: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: value }).format(new Date());
    return true;
  } catch {
    return false;
  }
}

export function validateSettingsTimezone(patch: Partial<Settings>): void {
  if (patch.timezone !== undefined && !isValidTimeZone(patch.timezone)) {
    throw new ApiError(400, 'VALIDATION_ERROR', 'The timezone is not a valid IANA timezone name.');
  }
}

export function setInternalSetting(db: RumeDatabase, key: string, value: unknown): void {
  const serialized = JSON.stringify(value);
  db.insert(settingsTable)
    .values({ key, value: serialized })
    .onConflictDoUpdate({
      target: settingsTable.key,
      set: { value: serialized },
    })
    .run();
}
