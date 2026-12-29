import { eq } from 'drizzle-orm';
import {
  LIMITS,
  type ModelWithProvider,
  type ProviderModelImportResultDto,
  type ProviderRuntimeConfig,
  type Settings,
} from '@rumecode/shared';
import { models as modelsTable, type RumeDatabase } from '@rumecode/database';
import { ApiError, conflict, notFound } from '../lib/errors';
import { ProviderService } from './providers';
import { getSettings, updateSettings } from './settings';

type ModelRow = typeof modelsTable.$inferSelect;

export interface ModelInput {
  providerId: string;
  modelId: string;
  displayName: string;
  contextWindow: number;
  maxOutputTokens: number;
  temperature: number;
  topP: number;
  timeoutMs: number;
  maxRetries: number;
  streaming: boolean;
  reasoningEffort: string | null;
  toolCalling: boolean;
  vision: boolean;
  inputPricePerMillion: number;
  outputPricePerMillion: number;
  fallbackModelId: string | null;
  isFavorite?: boolean;
}

export interface ModelUpdateInput {
  modelId?: string;
  displayName?: string;
  contextWindow?: number;
  maxOutputTokens?: number;
  temperature?: number;
  topP?: number;
  timeoutMs?: number;
  maxRetries?: number;
  streaming?: boolean;
  reasoningEffort?: string | null;
  toolCalling?: boolean;
  vision?: boolean;
  inputPricePerMillion?: number;
  outputPricePerMillion?: number;
  fallbackModelId?: string | null;
  isFavorite?: boolean;
}

export interface ResolvedChatModel {
  model: ModelWithProvider;
  runtime: ProviderRuntimeConfig;
  secrets: string[];
  fallback: {
    model: ModelWithProvider;
    runtime: ProviderRuntimeConfig;
    secrets: string[];
  } | null;
}

export class ModelService {
  constructor(
    private readonly db: RumeDatabase,
    private readonly providers: ProviderService,
  ) {}

  private toConfig(row: ModelRow): Omit<ModelWithProvider, 'provider'> {
    return {
      id: row.id,
      providerId: row.providerId,
      modelId: row.modelId,
      displayName: row.displayName,
      contextWindow: row.contextWindow,
      maxOutputTokens: row.maxOutputTokens,
      temperature: row.temperature,
      topP: row.topP,
      timeoutMs: row.timeoutMs,
      maxRetries: row.maxRetries,
      streaming: row.streaming,
      reasoningEffort: row.reasoningEffort,
      toolCalling: row.toolCalling,
      vision: row.vision,
      inputPricePerMillion: row.inputPricePerMillion,
      outputPricePerMillion: row.outputPricePerMillion,
      fallbackModelId: row.fallbackModelId,
      isFavorite: row.isFavorite,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    };
  }

  private withProvider(row: ModelRow): ModelWithProvider {
    return {
      ...this.toConfig(row),
      provider: this.providers.getSummary(row.providerId),
    };
  }

  private getRow(id: string): ModelRow {
    const row = this.db.select().from(modelsTable).where(eq(modelsTable.id, id)).get();
    if (!row) throw notFound('MODEL_NOT_FOUND', 'Model was not found.');
    return row;
  }

  list(): ModelWithProvider[] {
    const providerMap = new Map(this.providers.list().map((provider) => [provider.id, provider]));
    return this.db
      .select()
      .from(modelsTable)
      .all()
      .map((row) => {
        const provider = providerMap.get(row.providerId);
        if (!provider) return null;
        return { ...this.toConfig(row), provider };
      })
      .filter((model): model is ModelWithProvider => model !== null)
      .sort((left, right) => {
        if (left.isFavorite !== right.isFavorite) return left.isFavorite ? -1 : 1;
        return left.displayName.localeCompare(right.displayName);
      });
  }

  get(id: string): ModelWithProvider {
    return this.withProvider(this.getRow(id));
  }

  private assertFallback(fallbackModelId: string | null, selfId?: string): void {
    if (!fallbackModelId) return;
    if (selfId && fallbackModelId === selfId) {
      throw new ApiError(400, 'INVALID_FALLBACK', 'A model cannot be its own fallback.');
    }
    const exists = this.db
      .select({ id: modelsTable.id })
      .from(modelsTable)
      .where(eq(modelsTable.id, fallbackModelId))
      .get();
    if (!exists) throw new ApiError(400, 'INVALID_FALLBACK', 'The fallback model does not exist.');
  }

  async importFromProvider(
    providerId: string,
    modelIds?: string[],
  ): Promise<ProviderModelImportResultDto> {
    this.providers.getSummary(providerId);
    const discovered = await this.providers.fetchDiscoveredModels(providerId);
    const existingRows = this.db
      .select({ modelId: modelsTable.modelId })
      .from(modelsTable)
      .where(eq(modelsTable.providerId, providerId))
      .all();
    const existing = new Set(existingRows.map((row) => row.modelId));
    const requested = modelIds && modelIds.length > 0 ? new Set(modelIds) : null;
    const candidates = discovered.filter(
      (model) => model.id && (!requested || requested.has(model.id)),
    );
    if (requested && candidates.length === 0) {
      throw new ApiError(
        400,
        'NO_MATCHING_MODELS',
        'None of the selected models were returned by this provider.',
      );
    }
    const skipped = candidates.filter((model) => existing.has(model.id)).map((model) => model.id);
    const addedIds: string[] = [];
    const now = Date.now();
    this.db.transaction((tx) => {
      for (const info of candidates) {
        if (existing.has(info.id)) continue;
        const contextWindow = Math.min(
          Math.max(info.contextWindow ?? LIMITS.defaultContextWindow, 1024),
          LIMITS.maxContextWindow,
        );
        const maxOutputTokens = Math.min(
          Math.max(info.maxOutputTokens ?? LIMITS.defaultMaxOutputTokens, 1),
          contextWindow,
          LIMITS.maxOutputTokens,
        );
        const id = `model_${globalThis.crypto.randomUUID()}`;
        tx.insert(modelsTable)
          .values({
            id,
            providerId,
            modelId: info.id.slice(0, 200),
            displayName: (info.displayName || info.id).slice(0, 200),
            contextWindow,
            maxOutputTokens,
            temperature: 0.7,
            topP: 1,
            timeoutMs: 120_000,
            maxRetries: 2,
            streaming: true,
            reasoningEffort: info.reasoningEfforts?.[0] ?? null,
            toolCalling: info.supportsTools ?? true,
            vision: info.inputModalities?.includes('image') ?? false,
            inputPricePerMillion: Math.max(0, info.inputPricePerMillion ?? 0),
            outputPricePerMillion: Math.max(0, info.outputPricePerMillion ?? 0),
            fallbackModelId: null,
            isFavorite: false,
            createdAt: now,
            updatedAt: now,
          })
          .run();
        existing.add(info.id);
        addedIds.push(id);
      }
    });
    return { added: addedIds.map((id) => this.get(id)), skipped };
  }

  create(input: ModelInput): ModelWithProvider {
    this.providers.getSummary(input.providerId);
    this.assertFallback(input.fallbackModelId);
    const same = this.db
      .select({ id: modelsTable.id, modelId: modelsTable.modelId })
      .from(modelsTable)
      .where(eq(modelsTable.providerId, input.providerId))
      .all()
      .find((row) => row.modelId === input.modelId);
    if (same) throw conflict('MODEL_EXISTS', 'This model ID is already configured for the provider.');
    if (input.maxOutputTokens > input.contextWindow) {
      throw new ApiError(400, 'INVALID_MODEL_LIMITS', 'Max output tokens cannot exceed the context window.');
    }
    const now = Date.now();
    const id = `model_${globalThis.crypto.randomUUID()}`;
    this.db
      .insert(modelsTable)
      .values({
        id,
        providerId: input.providerId,
        modelId: input.modelId,
        displayName: input.displayName,
        contextWindow: input.contextWindow,
        maxOutputTokens: input.maxOutputTokens,
        temperature: input.temperature,
        topP: input.topP,
        timeoutMs: input.timeoutMs,
        maxRetries: input.maxRetries,
        streaming: input.streaming,
        reasoningEffort: input.reasoningEffort,
        toolCalling: input.toolCalling,
        vision: input.vision,
        inputPricePerMillion: input.inputPricePerMillion,
        outputPricePerMillion: input.outputPricePerMillion,
        fallbackModelId: input.fallbackModelId,
        isFavorite: input.isFavorite ?? false,
        createdAt: now,
        updatedAt: now,
      })
      .run();
    return this.get(id);
  }

  update(id: string, input: ModelUpdateInput): ModelWithProvider {
    const row = this.getRow(id);
    if (input.fallbackModelId !== undefined) {
      this.assertFallback(input.fallbackModelId, id);
    }
    if (input.modelId !== undefined) {
      const duplicate = this.db
        .select({ id: modelsTable.id, modelId: modelsTable.modelId, providerId: modelsTable.providerId })
        .from(modelsTable)
        .where(eq(modelsTable.providerId, row.providerId))
        .all()
        .find((candidate) => candidate.modelId === input.modelId && candidate.id !== id);
      if (duplicate) throw conflict('MODEL_EXISTS', 'This model ID is already configured for the provider.');
    }
    const nextContext = input.contextWindow ?? row.contextWindow;
    const nextOutput = input.maxOutputTokens ?? row.maxOutputTokens;
    if (nextOutput > nextContext) {
      throw new ApiError(400, 'INVALID_MODEL_LIMITS', 'Max output tokens cannot exceed the context window.');
    }
    const patch: Partial<typeof modelsTable.$inferInsert> = {
      updatedAt: Date.now(),
    };
    if (input.modelId !== undefined) patch.modelId = input.modelId;
    if (input.displayName !== undefined) patch.displayName = input.displayName;
    if (input.contextWindow !== undefined) patch.contextWindow = input.contextWindow;
    if (input.maxOutputTokens !== undefined) patch.maxOutputTokens = input.maxOutputTokens;
    if (input.temperature !== undefined) patch.temperature = input.temperature;
    if (input.topP !== undefined) patch.topP = input.topP;
    if (input.timeoutMs !== undefined) patch.timeoutMs = input.timeoutMs;
    if (input.maxRetries !== undefined) patch.maxRetries = input.maxRetries;
    if (input.streaming !== undefined) patch.streaming = input.streaming;
    if (input.reasoningEffort !== undefined) patch.reasoningEffort = input.reasoningEffort;
    if (input.toolCalling !== undefined) patch.toolCalling = input.toolCalling;
    if (input.vision !== undefined) patch.vision = input.vision;
    if (input.inputPricePerMillion !== undefined) patch.inputPricePerMillion = input.inputPricePerMillion;
    if (input.outputPricePerMillion !== undefined) patch.outputPricePerMillion = input.outputPricePerMillion;
    if (input.fallbackModelId !== undefined) patch.fallbackModelId = input.fallbackModelId;
    if (input.isFavorite !== undefined) patch.isFavorite = input.isFavorite;
    this.db.update(modelsTable).set(patch).where(eq(modelsTable.id, id)).run();
    return this.get(id);
  }

  delete(id: string): void {
    this.getRow(id);
    this.db.transaction((tx) => {
      tx.update(modelsTable)
        .set({ fallbackModelId: null })
        .where(eq(modelsTable.fallbackModelId, id))
        .run();
      tx.delete(modelsTable).where(eq(modelsTable.id, id)).run();
    });
    const settings = getSettings(this.db);
    const patch: Partial<Settings> = {};
    if (settings.defaultModelId === id) patch.defaultModelId = null;
    if (settings.defaultFallbackModelId === id) patch.defaultFallbackModelId = null;
    if (Object.keys(patch).length > 0) updateSettings(this.db, patch);
  }

  resolveForChat(chatModelId: string | null, projectDefaultModelId: string | null): ResolvedChatModel {
    const settings = getSettings(this.db);
    const requestedId = chatModelId ?? projectDefaultModelId ?? settings.defaultModelId;
    if (!requestedId) {
      throw new ApiError(400, 'NO_MODEL', 'Select a model before sending a message.');
    }
    let row = this.db.select().from(modelsTable).where(eq(modelsTable.id, requestedId)).get();
    if (!row && settings.defaultModelId && settings.defaultModelId !== requestedId) {
      row = this.db
        .select()
        .from(modelsTable)
        .where(eq(modelsTable.id, settings.defaultModelId))
        .get();
    }
    if (!row) throw new ApiError(400, 'NO_MODEL', 'The selected model no longer exists.');
    const runtime = this.providers.getRuntime(row.providerId, true);
    const model = this.withProvider(row);

    let fallback: ResolvedChatModel['fallback'] = null;
    const fallbackId =
      row.fallbackModelId && row.fallbackModelId !== row.id
        ? row.fallbackModelId
        : settings.defaultFallbackModelId && settings.defaultFallbackModelId !== row.id
          ? settings.defaultFallbackModelId
          : null;
    if (fallbackId) {
      const fallbackRow = this.db
        .select()
        .from(modelsTable)
        .where(eq(modelsTable.id, fallbackId))
        .get();
      if (fallbackRow) {
        try {
          const fallbackRuntime = this.providers.getRuntime(fallbackRow.providerId, true);
          fallback = {
            model: this.withProvider(fallbackRow),
            runtime: fallbackRuntime.config,
            secrets: fallbackRuntime.secrets,
          };
        } catch {
          fallback = null;
        }
      }
    }
    return {
      model,
      runtime: runtime.config,
      secrets: runtime.secrets,
      fallback,
    };
  }
}
