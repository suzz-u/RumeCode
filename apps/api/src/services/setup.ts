import type { z } from 'zod';
import {
  getPresetAdapter,
  getProviderPreset,
  setupSchema,
  type AgentMode,
} from '@rumecode/shared';
import {
  models as modelsTable,
  providers as providersTable,
  settings as settingsTable,
  users as usersTable,
  type RumeDatabase,
} from '@rumecode/database';
import { encryptJson, encryptString, hashPassword } from '@rumecode/security';
import { ApiError, conflict } from '../lib/errors';

export type SetupInput = z.infer<typeof setupSchema>;

export class SetupService {
  constructor(
    private readonly db: RumeDatabase,
    private readonly masterKey: Buffer,
  ) {}

  async run(input: SetupInput): Promise<{ userId: string; projectId: null }> {
    if (input.model && !input.provider) {
      throw new ApiError(400, 'INVALID_SETUP', 'A model requires a provider configuration.');
    }
    const passwordHash = await hashPassword(input.adminPassword);
    const now = Date.now();
    const userId = `user_${globalThis.crypto.randomUUID()}`;
    const providerId = input.provider ? `provider_${globalThis.crypto.randomUUID()}` : null;
    const modelDbId = input.model ? `model_${globalThis.crypto.randomUUID()}` : null;

    let providerValues: typeof providersTable.$inferInsert | null = null;
    if (input.provider) {
      const preset = getProviderPreset(input.provider.preset);
      const apiKey = input.provider.apiKey.trim();
      const headers = input.provider.customHeaders;
      providerValues = {
        id: providerId!,
        name: input.provider.name?.trim() || preset.label,
        preset: input.provider.preset,
        adapter:
          input.provider.preset === 'custom'
            ? input.provider.adapter
            : getPresetAdapter(input.provider.preset),
        baseUrl: input.provider.baseUrl,
        apiKeyEncrypted: apiKey ? encryptString(this.masterKey, apiKey) : null,
        customHeadersEncrypted: Object.keys(headers).length
          ? encryptJson(this.masterKey, headers)
          : null,
        proxyUrl: input.provider.proxyUrl ?? null,
        enabled: input.provider.enabled ?? true,
        apiKeyLast4: apiKey.length >= 4 ? apiKey.slice(-4) : null,
        createdAt: now,
        updatedAt: now,
      };
    }

    let modelValues: typeof modelsTable.$inferInsert | null = null;
    if (input.model && providerId && modelDbId) {
      if (input.model.maxOutputTokens > input.model.contextWindow) {
        throw new ApiError(400, 'INVALID_MODEL_LIMITS', 'Max output tokens cannot exceed the context window.');
      }
      modelValues = {
        id: modelDbId,
        providerId,
        modelId: input.model.modelId,
        displayName: input.model.displayName,
        contextWindow: input.model.contextWindow,
        maxOutputTokens: input.model.maxOutputTokens,
        temperature: 0.7,
        topP: 1,
        timeoutMs: 120_000,
        maxRetries: 2,
        streaming: true,
        reasoningEffort: input.model.reasoningEffort ?? null,
        toolCalling: input.model.toolCalling,
        vision: input.model.vision,
        inputPricePerMillion: input.model.inputPricePerMillion,
        outputPricePerMillion: input.model.outputPricePerMillion,
        fallbackModelId: null,
        isFavorite: true,
        createdAt: now,
        updatedAt: now,
      };
    }

    const settingRows: Array<[string, unknown]> = [
      ['language', input.language],
      ['theme', input.theme],
      ['workspaceName', input.workspaceName],
      ['aiLanguage', input.aiLanguage ?? 'auto'],
      ['defaultMode', 'ask' satisfies AgentMode],
      ['defaultModelId', modelDbId],
    ];

    this.db.transaction((tx) => {
      const existing = tx.select({ id: usersTable.id }).from(usersTable).limit(1).get();
      if (existing) throw conflict('SETUP_ALREADY_COMPLETE', 'RumeCode is already set up.');
      tx.insert(usersTable)
        .values({ id: userId, username: input.adminUsername, passwordHash, createdAt: now })
        .run();
      if (providerValues) tx.insert(providersTable).values(providerValues).run();
      if (modelValues) tx.insert(modelsTable).values(modelValues).run();
      for (const [key, value] of settingRows) {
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

    return { userId, projectId: null };
  }
}
