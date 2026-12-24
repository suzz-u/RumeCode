import {
  isRecord,
  type ProviderQuotaInfo,
  type ProviderQuotaWindow,
  type ProviderRuntimeConfig,
} from '@rumecode/shared';
import { normalizeProviderError } from './errors';
import { createHttpClient, fetchJson } from './http';

function headersFor(config: ProviderRuntimeConfig): Record<string, string> {
  const headers: Record<string, string> = {
    accept: 'application/json',
    'user-agent': 'RumeCode/0.1.0-alpha',
  };
  if (config.apiKey) headers.Authorization = `Bearer ${config.apiKey}`;
  return { ...headers, ...config.customHeaders };
}

function numberValue(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim()) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : undefined;
  }
  return undefined;
}

function percent(used: unknown, limit: unknown): number | undefined {
  const usedNumber = numberValue(used);
  const limitNumber = numberValue(limit);
  if (usedNumber === undefined || limitNumber === undefined || limitNumber <= 0) return undefined;
  return Math.max(0, Math.min(100, (usedNumber / limitNumber) * 100));
}

export async function fetchQuota(
  config: ProviderRuntimeConfig,
  signal?: AbortSignal,
): Promise<ProviderQuotaInfo | null> {
  if (!config.apiKey) return null;
  const client = createHttpClient(config.proxyUrl);
  try {
    if (config.preset === 'openkodo') {
      const url = new URL('/api/plugin/usage', config.baseUrl).toString();
      const payload = await fetchJson(
        client,
        url,
        { method: 'GET', headers: headersFor(config), timeoutMs: 15_000 },
        signal,
      );
      if (!isRecord(payload)) return null;
      const windows: ProviderQuotaWindow[] = [];
      const microsRemaining = numberValue(payload.credits_remaining_micros);
      const microsIncluded = numberValue(payload.credits_included_micros);
      const planPercent = numberValue(payload.plan_used_pct);
      const window5hPercent = numberValue(payload.window_5h_used_pct);
      const window7dPercent = numberValue(payload.window_7d_used_pct);
      if (planPercent !== undefined) {
        windows.push({
          label: 'Plan period',
          usedPercent: planPercent,
          ...(typeof payload.period_end === 'string' ? { resetsAt: payload.period_end } : {}),
        });
      }
      if (window5hPercent !== undefined) {
        windows.push({
          label: '5 hour window',
          usedPercent: window5hPercent,
          ...(typeof payload.resets_5h_at === 'string' ? { resetsAt: payload.resets_5h_at } : {}),
        });
      }
      if (window7dPercent !== undefined) {
        windows.push({
          label: '7 day window',
          usedPercent: window7dPercent,
          ...(typeof payload.resets_7d_at === 'string' ? { resetsAt: payload.resets_7d_at } : {}),
        });
      }
      return {
        source: 'OpenKodo GET /api/plugin/usage',
        fetchedAt: Date.now(),
        ...(typeof payload.plan === 'string' ? { plan: payload.plan } : {}),
        ...(microsRemaining !== undefined ? { creditsRemaining: microsRemaining / 1_000_000 } : {}),
        ...(microsIncluded !== undefined ? { creditsIncluded: microsIncluded / 1_000_000 } : {}),
        windows,
        note: 'Percentages are provided by OpenKodo. Credit values are plan credits, not a cash balance.',
      };
    }

    if (config.preset === 'deepseek') {
      const url = new URL('/user/balance', config.baseUrl).toString();
      const payload = await fetchJson(
        client,
        url,
        { method: 'GET', headers: headersFor(config), timeoutMs: 15_000 },
        signal,
      );
      if (!isRecord(payload)) return null;
      const infos = Array.isArray(payload.balance_infos) ? payload.balance_infos : [];
      const first = infos.length > 0 && isRecord(infos[0]) ? infos[0] : null;
      const total = first ? numberValue(first.total_balance) : undefined;
      return {
        source: 'DeepSeek GET /user/balance',
        fetchedAt: Date.now(),
        ...(total !== undefined ? { creditsRemaining: total } : {}),
        ...(first && typeof first.currency === 'string' ? { currency: first.currency } : {}),
        note:
          infos.length > 1
            ? 'DeepSeek returned balances in multiple currencies. The primary reported balance is shown.'
            : 'Account balance reported by DeepSeek.',
      };
    }

    if (config.preset === 'openrouter') {
      const url = `${config.baseUrl.replace(/\/+$/, '')}/key`;
      const payload = await fetchJson(
        client,
        url,
        { method: 'GET', headers: headersFor(config), timeoutMs: 15_000 },
        signal,
      );
      const data = isRecord(payload) && isRecord(payload.data) ? payload.data : null;
      if (!data) return null;
      const limit = numberValue(data.limit);
      const usage = numberValue(data.usage);
      const remaining = numberValue(data.limit_remaining);
      const windows: ProviderQuotaWindow[] = [];
      const usedPercent = percent(usage, limit);
      if (usedPercent !== undefined) {
        windows.push({
          label: 'API key limit',
          usedPercent,
          ...(usage !== undefined ? { used: usage } : {}),
          ...(limit !== undefined ? { limit } : {}),
        });
      }
      return {
        source: 'OpenRouter GET /api/v1/key',
        fetchedAt: Date.now(),
        ...(typeof data.label === 'string' ? { plan: data.label } : {}),
        ...(remaining !== undefined ? { creditsRemaining: remaining } : {}),
        ...(limit !== undefined ? { creditsIncluded: limit } : {}),
        windows,
        note:
          limit === undefined || limit === null
            ? 'This OpenRouter key has no configured spending limit.'
            : 'Credit and usage values are reported by OpenRouter.',
      };
    }

    return null;
  } catch (error) {
    throw normalizeProviderError(error, 'Quota request');
  } finally {
    await client.close();
  }
}
