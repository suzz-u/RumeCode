import {
  isAbortError,
  sleep,
  type ProviderModelInfo,
  type ProviderRuntimeConfig,
  type ProviderStreamEvent,
  type ProviderStreamRequest,
} from '@rumecode/shared';
import { ProviderError, normalizeProviderError } from './errors';
import { streamOpenAi, listOpenAiModels } from './openai';
import { streamAnthropic, listAnthropicModels } from './anthropic';
import { streamGemini, listGeminiModels } from './gemini';
import { fetchQuota } from './quota';

export {
  ProviderError,
  normalizeProviderError,
  providerErrorPayload,
  statusToProviderError,
} from './errors';
export type { ProviderErrorCode } from './errors';
export { fetchQuota } from './quota';
export type { ProviderFetch, HttpClient } from './http';

export async function listModels(
  config: ProviderRuntimeConfig,
  signal?: AbortSignal,
): Promise<ProviderModelInfo[]> {
  if (config.adapter === 'anthropic') return listAnthropicModels(config, signal);
  if (config.adapter === 'gemini') return listGeminiModels(config, signal);
  return listOpenAiModels(config, signal);
}

function adapterStream(
  config: ProviderRuntimeConfig,
  request: ProviderStreamRequest,
): AsyncGenerator<ProviderStreamEvent> {
  if (config.adapter === 'anthropic') return streamAnthropic(config, request);
  if (config.adapter === 'gemini') return streamGemini(config, request);
  return streamOpenAi(config, request);
}

function retryDelay(attempt: number, error: ProviderError): number {
  if (error.retryAfterMs !== null) return Math.min(60_000, Math.max(0, error.retryAfterMs));
  const base = Math.min(30_000, 500 * 2 ** attempt);
  return base + Math.floor(Math.random() * 250);
}

export interface StreamProviderOptions {
  maxRetries: number;
  autoRetry?: boolean;
}

/**
 * Streams a provider response, retrying only before any content was emitted.
 * This prevents duplicate text while still recovering from transient failures.
 */
export async function* streamProvider(
  config: ProviderRuntimeConfig,
  request: ProviderStreamRequest,
  options: StreamProviderOptions,
): AsyncGenerator<ProviderStreamEvent> {
  const maxRetries = options.autoRetry === false ? 0 : Math.max(0, Math.min(5, options.maxRetries));
  let attempt = 0;

  while (true) {
    let emitted = false;
    try {
      for await (const event of adapterStream(config, request)) {
        if (event.type !== 'usage' && event.type !== 'finish') emitted = true;
        yield event;
      }
      return;
    } catch (error) {
      const providerError = normalizeProviderError(error, 'Provider stream');
      if (providerError.code === 'aborted' || request.signal?.aborted) {
        throw providerError;
      }
      if (!providerError.retryable || emitted || attempt >= maxRetries) {
        throw providerError;
      }
      const delay = retryDelay(attempt, providerError);
      attempt += 1;
      try {
        await sleep(delay, request.signal);
      } catch (sleepError) {
        if (isAbortError(sleepError)) {
          throw new ProviderError({
            message: 'The provider request was aborted',
            code: 'aborted',
            cause: sleepError,
          });
        }
        throw normalizeProviderError(sleepError);
      }
    }
  }
}

export const PROVIDER_IMPLEMENTATIONS = {
  openai: 'OpenAI-compatible Chat Completions',
  anthropic: 'Anthropic Messages',
  gemini: 'Gemini generateContent',
} as const;
