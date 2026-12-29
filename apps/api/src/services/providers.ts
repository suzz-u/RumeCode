import { eq, inArray } from 'drizzle-orm';
import {
  getPresetAdapter,
  getProviderPreset,
  type ProviderAdapterKind,
  type ProviderModelInfo,
  type ProviderPresetId,
  type ProviderQuotaInfo,
  type ProviderRuntimeConfig,
  type ProviderSummary,
} from '@rumecode/shared';
import {
  fetchQuota,
  listModels,
  ProviderError,
  type ProviderErrorCode,
} from '@rumecode/providers';
import {
  models as modelsTable,
  providers as providersTable,
  type RumeDatabase,
} from '@rumecode/database';
import {
  decryptJson,
  decryptString,
  encryptJson,
  encryptString,
  redactSecrets,
} from '@rumecode/security';
import { ApiError, conflict, notFound } from '../lib/errors';
import { getSettings, updateSettings } from './settings';

type ProviderRow = typeof providersTable.$inferSelect;

export interface ProviderDraftInput {
  name?: string;
  preset: ProviderPresetId;
  adapter: ProviderAdapterKind;
  baseUrl: string;
  apiKey?: string;
  customHeaders?: Record<string, string>;
  proxyUrl?: string | null;
  enabled?: boolean;
}

export interface ProviderUpdateInput {
  name?: string;
  preset?: ProviderPresetId;
  adapter?: ProviderAdapterKind;
  baseUrl?: string;
  apiKey?: string;
  clearApiKey?: boolean;
  customHeaders?: Record<string, string>;
  proxyUrl?: string | null;
  enabled?: boolean;
}

export interface ProviderTestSuccess {
  ok: true;
  models: ProviderModelInfo[];
  message: string | null;
}

export interface ProviderTestFailure {
  ok: false;
  error: {
    code: string;
    message: string;
    details: string | null;
    providerCode: string | null;
    providerStatus: number | null;
    retryable: boolean;
  };
}

export type ProviderTestResult = ProviderTestSuccess | ProviderTestFailure;

function adapterForPreset(
  preset: ProviderPresetId,
  requested: ProviderAdapterKind,
): ProviderAdapterKind {
  return preset === 'custom' ? requested : getPresetAdapter(preset);
}

function last4(value: string): string | null {
  const trimmed = value.trim();
  return trimmed.length >= 4 ? trimmed.slice(-4) : null;
}

export function mapProviderError(error: ProviderError): {
  code: string;
  message: string;
  details: string | null;
  providerCode: string | null;
  providerStatus: number | null;
  retryable: boolean;
} {
  const codes: Record<ProviderErrorCode, string> = {
    auth: 'PROVIDER_AUTH',
    rate_limit: 'PROVIDER_RATE_LIMIT',
    insufficient_credits: 'PROVIDER_INSUFFICIENT_CREDITS',
    model_not_found: 'PROVIDER_MODEL_NOT_FOUND',
    bad_request: 'PROVIDER_BAD_REQUEST',
    server: 'PROVIDER_SERVER',
    network: 'PROVIDER_UNREACHABLE',
    timeout: 'PROVIDER_TIMEOUT',
    aborted: 'REQUEST_ABORTED',
    invalid_response: 'PROVIDER_INVALID_RESPONSE',
    unsupported: 'PROVIDER_UNSUPPORTED',
    unknown: 'PROVIDER_ERROR',
  };
  return {
    code: codes[error.code] ?? 'PROVIDER_ERROR',
    message: error.message,
    details: error.details,
    providerCode: error.providerCode,
    providerStatus: error.status,
    retryable: error.retryable,
  };
}

function recursivelyRedact(value: string | null, secrets: string[]): string | null {
  return value === null ? null : redactSecrets(value, secrets);
}

export class ProviderService {
  constructor(
    private readonly db: RumeDatabase,
    private readonly masterKey: Buffer,
  ) {}

  private getRow(id: string): ProviderRow {
    const row = this.db.select().from(providersTable).where(eq(providersTable.id, id)).get();
    if (!row) throw notFound('PROVIDER_NOT_FOUND', 'Provider was not found.');
    return row;
  }

  private decryptHeaders(row: ProviderRow): Record<string, string> {
    if (!row.customHeadersEncrypted) return {};
    try {
      const value = decryptJson<unknown>(this.masterKey, row.customHeadersEncrypted);
      if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
      const headers: Record<string, string> = {};
      for (const [key, headerValue] of Object.entries(value)) {
        if (typeof headerValue === 'string') headers[key] = headerValue;
      }
      return headers;
    } catch {
      throw new ApiError(500, 'ENCRYPTION_FAILED', 'The provider headers could not be decrypted.');
    }
  }

  private decryptApiKey(row: ProviderRow): string {
    if (!row.apiKeyEncrypted) return '';
    try {
      return decryptString(this.masterKey, row.apiKeyEncrypted);
    } catch {
      throw new ApiError(500, 'ENCRYPTION_FAILED', 'The API key could not be decrypted.');
    }
  }

  private toSummary(row: ProviderRow): ProviderSummary {
    const headers = this.decryptHeaders(row);
    return {
      id: row.id,
      name: row.name,
      preset: row.preset as ProviderPresetId,
      adapter: row.adapter as ProviderAdapterKind,
      baseUrl: row.baseUrl,
      hasApiKey: Boolean(row.apiKeyEncrypted),
      apiKeyLast4: row.apiKeyLast4,
      customHeaderNames: Object.keys(headers),
      proxyUrl: row.proxyUrl,
      enabled: row.enabled,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    };
  }

  list(): ProviderSummary[] {
    return this.db
      .select()
      .from(providersTable)
      .all()
      .map((row) => this.toSummary(row))
      .sort((left, right) => left.name.localeCompare(right.name));
  }

  getSummary(id: string): ProviderSummary {
    return this.toSummary(this.getRow(id));
  }

  runtimeFromRow(row: ProviderRow, requireEnabled: boolean): {
    config: ProviderRuntimeConfig;
    apiKey: string;
    headers: Record<string, string>;
  } {
    if (requireEnabled && !row.enabled) {
      throw new ApiError(400, 'PROVIDER_DISABLED', 'The provider is disabled.');
    }
    const preset = row.preset as ProviderPresetId;
    const known = getProviderPreset(preset);
    const adapter = known ? adapterForPreset(preset, row.adapter as ProviderAdapterKind) : 'openai';
    const apiKey = this.decryptApiKey(row);
    const headers = this.decryptHeaders(row);
    return {
      config: {
        preset,
        adapter,
        baseUrl: row.baseUrl,
        apiKey,
        customHeaders: headers,
        proxyUrl: row.proxyUrl,
      },
      apiKey,
      headers,
    };
  }

  getRuntime(providerId: string, requireEnabled = false): {
    config: ProviderRuntimeConfig;
    summary: ProviderSummary;
    secrets: string[];
  } {
    const row = this.getRow(providerId);
    const runtime = this.runtimeFromRow(row, requireEnabled);
    return {
      config: runtime.config,
      summary: this.toSummary(row),
      secrets: [runtime.apiKey, ...Object.values(runtime.headers)].filter(Boolean),
    };
  }

  create(input: ProviderDraftInput): ProviderSummary {
    const preset = getProviderPreset(input.preset);
    if (!preset) throw new ApiError(400, 'INVALID_PRESET', 'Unknown provider preset.');
    const adapter = adapterForPreset(input.preset, input.adapter);
    const apiKey = (input.apiKey ?? '').trim();
    const headers = input.customHeaders ?? {};
    const now = Date.now();
    const id = `provider_${globalThis.crypto.randomUUID()}`;
    try {
      this.db
        .insert(providersTable)
        .values({
          id,
          name: input.name?.trim() || preset.label,
          preset: input.preset,
          adapter,
          baseUrl: input.baseUrl,
          apiKeyEncrypted: apiKey ? encryptString(this.masterKey, apiKey) : null,
          customHeadersEncrypted: Object.keys(headers).length
            ? encryptJson(this.masterKey, headers)
            : null,
          proxyUrl: input.proxyUrl ?? null,
          enabled: input.enabled ?? true,
          apiKeyLast4: apiKey ? last4(apiKey) : null,
          createdAt: now,
          updatedAt: now,
        })
        .run();
    } catch (error) {
      if ((error as { code?: string }).code?.includes('CONSTRAINT')) {
        throw conflict('PROVIDER_CONFLICT', 'The provider could not be saved.');
      }
      throw error;
    }
    return this.getSummary(id);
  }

  update(id: string, input: ProviderUpdateInput): ProviderSummary {
    const row = this.getRow(id);
    const preset = (input.preset ?? row.preset) as ProviderPresetId;
    const adapter = adapterForPreset(preset, (input.adapter ?? row.adapter) as ProviderAdapterKind);
    let apiKeyEncrypted = row.apiKeyEncrypted;
    let apiKeyLast4 = row.apiKeyLast4;
    if (input.clearApiKey) {
      apiKeyEncrypted = null;
      apiKeyLast4 = null;
    } else if (input.apiKey !== undefined && input.apiKey.trim()) {
      const apiKey = input.apiKey.trim();
      apiKeyEncrypted = encryptString(this.masterKey, apiKey);
      apiKeyLast4 = last4(apiKey);
    }
    let customHeadersEncrypted = row.customHeadersEncrypted;
    if (input.customHeaders !== undefined) {
      customHeadersEncrypted = Object.keys(input.customHeaders).length
        ? encryptJson(this.masterKey, input.customHeaders)
        : null;
    }
    this.db
      .update(providersTable)
      .set({
        name: input.name?.trim() || row.name,
        preset,
        adapter,
        baseUrl: input.baseUrl ?? row.baseUrl,
        apiKeyEncrypted,
        apiKeyLast4,
        customHeadersEncrypted,
        proxyUrl: input.proxyUrl === undefined ? row.proxyUrl : input.proxyUrl,
        enabled: input.enabled ?? row.enabled,
        updatedAt: Date.now(),
      })
      .where(eq(providersTable.id, id))
      .run();
    return this.getSummary(id);
  }

  delete(id: string): void {
    this.getRow(id);
    const modelRows = this.db
      .select({ id: modelsTable.id })
      .from(modelsTable)
      .where(eq(modelsTable.providerId, id))
      .all();
    const modelIds = modelRows.map((row) => row.id);
    if (modelIds.length > 0) {
      this.db.transaction((tx) => {
        tx.update(modelsTable)
          .set({ fallbackModelId: null })
          .where(inArray(modelsTable.fallbackModelId, modelIds))
          .run();
        tx.delete(providersTable).where(eq(providersTable.id, id)).run();
      });
      const settings = getSettings(this.db);
      const patch: Partial<typeof settings> = {};
      if (settings.defaultModelId && modelIds.includes(settings.defaultModelId)) patch.defaultModelId = null;
      if (settings.defaultFallbackModelId && modelIds.includes(settings.defaultFallbackModelId)) {
        patch.defaultFallbackModelId = null;
      }
      if (Object.keys(patch).length > 0) updateSettings(this.db, patch);
    } else {
      this.db.delete(providersTable).where(eq(providersTable.id, id)).run();
    }
  }

  private runtimeForDraft(input: ProviderDraftInput): {
    config: ProviderRuntimeConfig;
    secrets: string[];
  } {
    const apiKey = (input.apiKey ?? '').trim();
    const headers = input.customHeaders ?? {};
    return {
      config: {
        preset: input.preset,
        adapter: adapterForPreset(input.preset, input.adapter),
        baseUrl: input.baseUrl,
        apiKey,
        customHeaders: headers,
        proxyUrl: input.proxyUrl ?? null,
      },
      secrets: [apiKey, ...Object.values(headers)].filter(Boolean),
    };
  }

  private async testRuntime(
    config: ProviderRuntimeConfig,
    secrets: string[],
  ): Promise<ProviderTestResult> {
    try {
      const models = await listModels(config);
      return {
        ok: true,
        models,
        message: models.length > 0 ? null : 'The provider returned no models.',
      };
    } catch (error) {
      if (error instanceof ProviderError) {
        const mapped = mapProviderError(error);
        return {
          ok: false,
          error: {
            ...mapped,
            message: redactSecrets(mapped.message, secrets),
            details: recursivelyRedact(mapped.details, secrets),
          },
        };
      }
      return {
        ok: false,
        error: {
          code: 'PROVIDER_ERROR',
          message: redactSecrets(
            error instanceof Error ? error.message : 'Connection test failed.',
            secrets,
          ),
          details: null,
          providerCode: null,
          providerStatus: null,
          retryable: false,
        },
      };
    }
  }

  testDraft(input: ProviderDraftInput): Promise<ProviderTestResult> {
    const runtime = this.runtimeForDraft(input);
    return this.testRuntime(runtime.config, runtime.secrets);
  }

  testExisting(id: string): Promise<ProviderTestResult> {
    const row = this.getRow(id);
    const runtime = this.runtimeFromRow(row, false);
    const secrets = [runtime.apiKey, ...Object.values(runtime.headers)].filter(Boolean);
    return this.testRuntime(runtime.config, secrets);
  }

  async fetchDiscoveredModels(id: string): Promise<ProviderModelInfo[]> {
    const runtime = this.getRuntime(id, false);
    try {
      return await listModels(runtime.config);
    } catch (error) {
      if (error instanceof ProviderError) {
        const mapped = mapProviderError(error);
        throw new ApiError(502, mapped.code, redactSecrets(mapped.message, runtime.secrets), {
          details: recursivelyRedact(mapped.details, runtime.secrets),
          extra: {
            providerCode: mapped.providerCode,
            providerStatus: mapped.providerStatus,
            retryable: mapped.retryable,
          },
        });
      }
      throw error;
    }
  }

  async quota(id: string): Promise<{
    available: boolean;
    quota: ProviderQuotaInfo | null;
    reason: string | null;
  }> {
    const runtime = this.getRuntime(id, false);
    try {
      const quota = await fetchQuota(runtime.config);
      return {
        available: quota !== null,
        quota,
        reason: quota === null ? 'This provider does not expose a supported limit endpoint.' : null,
      };
    } catch (error) {
      if (error instanceof ProviderError) {
        const mapped = mapProviderError(error);
        throw new ApiError(502, mapped.code, redactSecrets(mapped.message, runtime.secrets), {
          details: recursivelyRedact(mapped.details, runtime.secrets),
          extra: {
            providerCode: mapped.providerCode,
            providerStatus: mapped.providerStatus,
            retryable: mapped.retryable,
          },
        });
      }
      throw error;
    }
  }
}
