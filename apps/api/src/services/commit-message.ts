import {
  createId,
  estimateTokens,
  type GitCommitMessageDto,
  type ProviderMessage,
  type ProviderStreamRequest,
  type UsageInfo,
} from '@rumecode/shared';
import { buildCommitMessagePrompt, normalizeCommitMessage } from '@rumecode/agent';
import { ProviderError, normalizeProviderError, streamProvider } from '@rumecode/providers';
import { redactSecrets } from '@rumecode/security';
import { usageRecords as usageTable, type RumeDatabase } from '@rumecode/database';
import { ApiError, badRequest } from '../lib/errors';
import type { RunnerClient } from '../lib/runner-client';
import { estimateProviderInputTokens } from './agent-context';
import type { ModelService } from './models';
import type { ProjectService } from './projects';
import { mapProviderError } from './providers';
import { getSettings } from './settings';

const MAX_DIFF_CHARS = 24_000;
const MAX_MESSAGE_OUTPUT_TOKENS = 512;

function truncateToTokenBudget(
  text: string,
  maxTokens: number,
): { text: string; truncated: boolean } {
  if (estimateTokens(text) <= maxTokens) return { text, truncated: false };
  let low = 0;
  let high = text.length;
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    if (estimateTokens(text.slice(0, mid)) <= maxTokens) low = mid;
    else high = mid - 1;
  }
  return { text: text.slice(0, low), truncated: true };
}

export class CommitMessageService {
  constructor(
    private readonly db: RumeDatabase,
    private readonly models: ModelService,
    private readonly projects: ProjectService,
    private readonly runner: RunnerClient,
  ) {}

  async generate(projectId: string): Promise<GitCommitMessageDto> {
    const project = this.projects.get(projectId);
    const diffResult = await this.runner.gitDiff(project.id, { staged: true });
    const rawDiff = diffResult.diff.trim();
    if (!rawDiff) {
      throw badRequest(
        'GIT_NOTHING_STAGED',
        'Stage changes before generating a commit message.',
      );
    }
    const resolved = this.models.resolveForChat(null, project.defaultModelId);
    const settings = getSettings(this.db);
    const maxOutputTokens = Math.max(
      1,
      Math.min(MAX_MESSAGE_OUTPUT_TOKENS, resolved.model.maxOutputTokens),
    );
    const diffTokenBudget = Math.max(
      192,
      resolved.model.contextWindow - maxOutputTokens - 1024,
    );
    const cappedDiff =
      rawDiff.length > MAX_DIFF_CHARS ? rawDiff.slice(0, MAX_DIFF_CHARS) : rawDiff;
    const limited = truncateToTokenBudget(cappedDiff, diffTokenBudget);
    const language = settings.aiLanguage === 'auto' ? settings.language : settings.aiLanguage;
    const prompt = buildCommitMessagePrompt({
      diff: limited.text,
      truncated:
        diffResult.truncated ||
        limited.truncated ||
        cappedDiff.length < rawDiff.length,
      language,
    });
    const messages: ProviderMessage[] = [
      { role: 'system', content: prompt.system },
      { role: 'user', content: prompt.user },
    ];
    const request: ProviderStreamRequest = {
      model: resolved.model.modelId,
      messages,
      temperature: 0.2,
      topP: 1,
      maxOutputTokens,
      reasoningEffort: null,
      stream: false,
      timeoutMs: resolved.model.timeoutMs,
    };
    const startedAt = Date.now();
    let firstTokenAt: number | null = null;
    let text = '';
    let usage: UsageInfo | null = null;
    try {
      for await (const event of streamProvider(resolved.runtime, request, {
        maxRetries: resolved.model.maxRetries,
        autoRetry: settings.autoRetry,
      })) {
        if (event.type === 'text') {
          if (firstTokenAt === null) firstTokenAt = Date.now();
          text += event.delta;
        } else if (event.type === 'usage') {
          usage = event.usage;
        }
      }
    } catch (error) {
      const providerError =
        error instanceof ProviderError
          ? error
          : normalizeProviderError(error, 'Commit message request');
      const mapped = mapProviderError(providerError);
      throw new ApiError(502, mapped.code, redactSecrets(mapped.message, resolved.secrets), {
        details: mapped.details ? redactSecrets(mapped.details, resolved.secrets) : null,
        extra: {
          providerCode: mapped.providerCode,
          providerStatus: mapped.providerStatus,
          retryable: mapped.retryable,
        },
      });
    }
    const message = normalizeCommitMessage(text);
    if (!message) {
      throw new ApiError(
        502,
        'COMMIT_MESSAGE_EMPTY',
        'The provider returned an empty commit message.',
      );
    }
    const completedAt = Date.now();
    const inputTokens = usage?.inputTokens ?? estimateProviderInputTokens(messages, '');
    const outputTokens = usage?.outputTokens ?? estimateTokens(message);
    const estimated = !usage;
    const costUsd =
      (Math.max(0, inputTokens) * Math.max(0, resolved.model.inputPricePerMillion)) / 1_000_000 +
      (Math.max(0, outputTokens) * Math.max(0, resolved.model.outputPricePerMillion)) / 1_000_000;
    const generationMs = firstTokenAt !== null ? Math.max(0, completedAt - firstTokenAt) : null;
    this.db
      .insert(usageTable)
      .values({
        id: createId('usage'),
        chatId: null,
        projectId: project.id,
        agentRunId: null,
        providerId: resolved.model.providerId,
        modelDbId: resolved.model.id,
        providerName: resolved.model.provider.name,
        modelName: resolved.model.modelId,
        inputTokens,
        outputTokens,
        cachedTokens: usage?.cachedTokens ?? 0,
        costUsd,
        estimated,
        durationMs: completedAt - startedAt,
        ttftMs: firstTokenAt !== null ? firstTokenAt - startedAt : null,
        generationMs,
        tokensPerSec:
          generationMs !== null && generationMs > 0 ? outputTokens / (generationMs / 1000) : null,
        status: 'success',
        errorCode: null,
        createdAt: completedAt,
      })
      .run();
    return { message };
  }
}
