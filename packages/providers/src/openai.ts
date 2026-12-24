import {
  createId,
  isRecord,
  type ProviderFinishReason,
  type ProviderMessage,
  type ProviderModelInfo,
  type ProviderStreamEvent,
  type ProviderStreamRequest,
  type ProviderTool,
  type ToolCall,
  type UsageInfo,
} from '@rumecode/shared';
import { ProviderError, normalizeProviderError } from './errors';
import {
  createHttpClient,
  createRequestSignal,
  fetchJson,
  isJsonResponse,
  throwForProviderResponse,
} from './http';
import { parseSseStream } from './sse';
import type { ProviderRuntimeConfig } from '@rumecode/shared';

const INCLUDE_STREAM_USAGE_PRESETS = new Set([
  'openai',
  'deepseek',
  'openrouter',
  'openkodo',
  'malibu',
  'groq',
  'mistral',
  'xai',
  'alibaba',
  'siliconflow',
  'together',
  'fireworks',
]);

function endpoint(baseUrl: string, suffix: string): string {
  const base = baseUrl.replace(/\/+$/, '');
  return base.endsWith(`/${suffix}`) ? base : `${base}/${suffix}`;
}

function buildHeaders(config: ProviderRuntimeConfig, accept: string): Record<string, string> {
  const headers: Record<string, string> = {
    accept,
    'content-type': 'application/json',
    'user-agent': 'RumeCode/0.1.0-alpha',
  };
  if (config.apiKey) headers.Authorization = `Bearer ${config.apiKey}`;
  return { ...headers, ...config.customHeaders };
}

function serializeToolCall(call: ToolCall): Record<string, unknown> {
  return {
    id: call.id,
    type: 'function',
    function: {
      name: call.name,
      arguments: typeof call.arguments === 'string' ? call.arguments : JSON.stringify(call.arguments ?? {}),
    },
  };
}

function serializeMessage(message: ProviderMessage): Record<string, unknown> {
  if (message.role === 'system' || message.role === 'user') {
    if (typeof message.content === 'string') {
      return { role: message.role, content: message.content };
    }
    return {
      role: message.role,
      content: message.content.map((part) => {
        if (part.type === 'text') return { type: 'text', text: part.text };
        return {
          type: 'image_url',
          image_url: { url: `data:${part.mime};base64,${part.dataBase64}` },
        };
      }),
    };
  }
  if (message.role === 'assistant') {
    const serialized: Record<string, unknown> = {
      role: 'assistant',
      content: message.content,
    };
    if (message.toolCalls && message.toolCalls.length > 0) {
      serialized.tool_calls = message.toolCalls.map(serializeToolCall);
    }
    return serialized;
  }
  return {
    role: 'tool',
    tool_call_id: message.toolCallId,
    name: message.name,
    content: message.content,
  };
}

function serializeTools(tools: ProviderTool[]): Record<string, unknown>[] {
  return tools.map((tool) => ({
    type: 'function',
    function: {
      name: tool.name,
      description: tool.description,
      parameters: tool.parameters,
    },
  }));
}

function mapFinishReason(reason: unknown): ProviderFinishReason {
  if (typeof reason !== 'string') return 'unknown';
  switch (reason) {
    case 'stop':
      return 'stop';
    case 'length':
      return 'length';
    case 'tool_calls':
    case 'function_call':
      return 'tool_calls';
    case 'content_filter':
      return 'content_filter';
    default:
      return 'unknown';
  }
}

function parseUsage(value: unknown): UsageInfo | null {
  if (!isRecord(value)) return null;
  const prompt = value.prompt_tokens ?? value.input_tokens;
  const completion = value.completion_tokens ?? value.output_tokens;
  if (typeof prompt !== 'number' && typeof completion !== 'number') return null;
  const promptDetails = isRecord(value.prompt_tokens_details) ? value.prompt_tokens_details : null;
  const cached =
    typeof promptDetails?.cached_tokens === 'number'
      ? promptDetails.cached_tokens
      : typeof value.prompt_cache_hit_tokens === 'number'
        ? value.prompt_cache_hit_tokens
        : typeof value.cached_prompt_tokens === 'number'
          ? value.cached_prompt_tokens
          : undefined;
  return {
    inputTokens: typeof prompt === 'number' ? Math.max(0, prompt) : 0,
    outputTokens: typeof completion === 'number' ? Math.max(0, completion) : 0,
    ...(cached !== undefined ? { cachedTokens: Math.max(0, cached) } : {}),
  };
}

function errorFromChunk(errorValue: unknown): ProviderError {
  let message = 'The provider reported an error';
  let providerCode: string | null = null;
  if (isRecord(errorValue)) {
    if (typeof errorValue.message === 'string') message = errorValue.message;
    if (typeof errorValue.code === 'string') providerCode = errorValue.code;
    else if (typeof errorValue.type === 'string') providerCode = errorValue.type;
  } else if (typeof errorValue === 'string') {
    message = errorValue;
  }
  const lower = `${providerCode ?? ''} ${message}`.toLowerCase();
  let code: ProviderError['code'] = 'unknown';
  let retryable = false;
  if (lower.includes('rate') || lower.includes('429')) {
    code = 'rate_limit';
    retryable = true;
  } else if (lower.includes('credit') || lower.includes('billing') || lower.includes('balance')) {
    code = 'insufficient_credits';
  } else if (lower.includes('model') && (lower.includes('not found') || lower.includes('unknown'))) {
    code = 'model_not_found';
  } else if (lower.includes('auth') || lower.includes('api key') || lower.includes('unauthorized')) {
    code = 'auth';
  } else if (lower.includes('timeout')) {
    code = 'timeout';
    retryable = true;
  } else if (lower.includes('server') || lower.includes('overloaded') || lower.includes('unavailable')) {
    code = 'server';
    retryable = true;
  }
  return new ProviderError({
    message,
    code,
    retryable,
    providerCode,
    details: JSON.stringify(errorValue).slice(0, 4000),
  });
}

function parseToolArguments(raw: string): unknown {
  const trimmed = raw.trim();
  if (!trimmed) return {};
  try {
    return JSON.parse(trimmed) as unknown;
  } catch {
    return raw;
  }
}

interface ToolCallAccumulator {
  id: string | null;
  name: string;
  arguments: string;
}

function accumulateToolCalls(
  accumulator: Map<number, ToolCallAccumulator>,
  value: unknown,
): void {
  if (!Array.isArray(value)) return;
  for (const [position, rawCall] of value.entries()) {
    if (!isRecord(rawCall)) continue;
    const index = typeof rawCall.index === 'number' ? rawCall.index : position;
    const current = accumulator.get(index) ?? { id: null, name: '', arguments: '' };
    if (typeof rawCall.id === 'string' && rawCall.id) current.id = rawCall.id;
    const fn = isRecord(rawCall.function) ? rawCall.function : null;
    if (fn) {
      if (typeof fn.name === 'string' && fn.name) {
        current.name = current.name || fn.name;
      }
      if (typeof fn.arguments === 'string') {
        current.arguments += fn.arguments;
      } else if (fn.arguments !== undefined && fn.arguments !== null) {
        current.arguments += JSON.stringify(fn.arguments);
      }
    }
    accumulator.set(index, current);
  }
}

function finalizeToolCalls(accumulator: Map<number, ToolCallAccumulator>): ToolCall[] {
  return [...accumulator.entries()]
    .sort(([left], [right]) => left - right)
    .map(([, item]) => ({
      id: item.id || createId('call'),
      name: item.name || 'unknown_tool',
      arguments: parseToolArguments(item.arguments),
    }))
    .filter((call) => call.name !== 'unknown_tool' || call.arguments !== undefined);
}

function requestBody(
  config: ProviderRuntimeConfig,
  model: string,
  request: ProviderStreamRequest,
): Record<string, unknown> {
  const body: Record<string, unknown> = {
    model,
    messages: request.messages.map(serializeMessage),
    stream: request.stream ?? true,
  };
  if (request.stream !== false && INCLUDE_STREAM_USAGE_PRESETS.has(config.preset)) {
    body.stream_options = { include_usage: true };
  }
  if (request.temperature !== undefined) body.temperature = request.temperature;
  if (request.topP !== undefined) body.top_p = request.topP;
  if (request.maxOutputTokens !== undefined) {
    if (config.preset === 'openai') body.max_completion_tokens = request.maxOutputTokens;
    else body.max_tokens = request.maxOutputTokens;
  }
  if (request.reasoningEffort) body.reasoning_effort = request.reasoningEffort;
  if (request.tools && request.tools.length > 0) {
    body.tools = serializeTools(request.tools);
    body.tool_choice = 'auto';
  }
  return body;
}

function completionEventsFromJson(
  payload: unknown,
): ProviderStreamEvent[] {
  if (!isRecord(payload)) {
    throw new ProviderError({
      message: 'The provider returned an unexpected completion response',
      code: 'invalid_response',
    });
  }
  if (payload.error !== undefined) throw errorFromChunk(payload.error);
  const events: ProviderStreamEvent[] = [];
  const choices = Array.isArray(payload.choices) ? payload.choices : [];
  const choice = isRecord(choices[0]) ? choices[0] : null;
  const message = choice && isRecord(choice.message) ? choice.message : null;
  const content = message && typeof message.content === 'string' ? message.content : '';
  const reasoning =
    message && typeof message.reasoning_content === 'string'
      ? message.reasoning_content
      : message && typeof message.reasoning === 'string'
        ? message.reasoning
        : '';
  if (reasoning) events.push({ type: 'reasoning', delta: reasoning });
  if (content) events.push({ type: 'text', delta: content });

  const toolCalls: ToolCall[] = [];
  if (message && Array.isArray(message.tool_calls)) {
    for (const [index, rawCall] of message.tool_calls.entries()) {
      if (!isRecord(rawCall)) continue;
      const fn = isRecord(rawCall.function) ? rawCall.function : null;
      if (!fn || typeof fn.name !== 'string') continue;
      const rawArgs =
        typeof fn.arguments === 'string'
          ? fn.arguments
          : fn.arguments !== undefined
            ? JSON.stringify(fn.arguments)
            : '';
      toolCalls.push({
        id: typeof rawCall.id === 'string' && rawCall.id ? rawCall.id : createId('call'),
        name: fn.name,
        arguments: parseToolArguments(rawArgs),
      });
    }
  }
  if (toolCalls.length > 0) events.push({ type: 'tool_calls', calls: toolCalls });
  const usage = parseUsage(payload.usage);
  if (usage) events.push({ type: 'usage', usage });
  const finish = mapFinishReason(choice?.finish_reason);
  events.push({
    type: 'finish',
    reason: toolCalls.length > 0 ? 'tool_calls' : finish,
  });
  return events;
}

export async function* streamOpenAi(
  config: ProviderRuntimeConfig,
  request: ProviderStreamRequest,
): AsyncGenerator<ProviderStreamEvent> {
  const client = createHttpClient(config.proxyUrl);
  const requestSignal = createRequestSignal(request.signal, request.timeoutMs ?? 120_000);
  const url = endpoint(config.baseUrl, 'chat/completions');
  const stream = request.stream ?? true;
  const headers = buildHeaders(config, stream ? 'text/event-stream' : 'application/json');

  try {
    const response = await client.fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify(requestBody(config, request.model, request)),
      signal: requestSignal.signal,
    });

    if (!response.ok) await throwForProviderResponse(response);

    if (!stream || isJsonResponse(response) || !response.body) {
      const payload: unknown = await response.json();
      for (const event of completionEventsFromJson(payload)) yield event;
      return;
    }

    let finishReason: ProviderFinishReason = 'unknown';
    let usage: UsageInfo | null = null;
    const toolCalls = new Map<number, ToolCallAccumulator>();

    for await (const sse of parseSseStream(response.body)) {
      const data = sse.data.trim();
      if (!data) continue;
      if (data === '[DONE]') break;
      let payload: unknown;
      try {
        payload = JSON.parse(data);
      } catch (error) {
        throw new ProviderError({
          message: 'The provider sent an invalid streaming event',
          code: 'invalid_response',
          details: data.slice(0, 2000),
          cause: error,
        });
      }
      if (!isRecord(payload)) continue;
      if (payload.error !== undefined) throw errorFromChunk(payload.error);

      const chunkUsage = parseUsage(payload.usage);
      if (chunkUsage) usage = chunkUsage;

      const choices = Array.isArray(payload.choices) ? payload.choices : [];
      const choice = choices.length > 0 && isRecord(choices[0]) ? choices[0] : null;
      if (!choice) continue;
      const delta = isRecord(choice.delta) ? choice.delta : null;
      if (delta) {
        const reasoning =
          typeof delta.reasoning_content === 'string'
            ? delta.reasoning_content
            : typeof delta.reasoning === 'string'
              ? delta.reasoning
              : '';
        if (reasoning) yield { type: 'reasoning', delta: reasoning };
        if (typeof delta.content === 'string' && delta.content) {
          yield { type: 'text', delta: delta.content };
        }
        if (delta.tool_calls !== undefined) {
          accumulateToolCalls(toolCalls, delta.tool_calls);
        }
      }
      if (choice.finish_reason !== undefined && choice.finish_reason !== null) {
        finishReason = mapFinishReason(choice.finish_reason);
      }
    }

    const calls = finalizeToolCalls(toolCalls);
    if (calls.length > 0) {
      yield { type: 'tool_calls', calls };
      finishReason = 'tool_calls';
    }
    if (usage) yield { type: 'usage', usage };
    yield { type: 'finish', reason: finishReason };
  } catch (error) {
    if (requestSignal.timedOut() && !(error instanceof ProviderError)) {
      throw new ProviderError({
        message: 'The provider stream timed out',
        code: 'timeout',
        retryable: true,
        cause: error,
      });
    }
    throw normalizeProviderError(error, 'OpenAI-compatible request');
  } finally {
    requestSignal.cleanup();
    await client.close();
  }
}

function positiveNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : undefined;
}

function toNumber(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim()) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : undefined;
  }
  return undefined;
}

function transformModel(raw: unknown, preset: ProviderRuntimeConfig['preset']): ProviderModelInfo | null {
  if (!isRecord(raw)) return null;
  const rawId = raw.id ?? raw.name ?? raw.model;
  if (typeof rawId !== 'string' || !rawId) return null;
  const id = rawId.startsWith('models/') ? rawId.slice('models/'.length) : rawId;

  const topProvider = isRecord(raw.top_provider) ? raw.top_provider : null;
  const architecture = isRecord(raw.architecture) ? raw.architecture : null;
  const pricing = isRecord(raw.pricing) ? raw.pricing : null;

  const contextWindow = positiveNumber(
    raw.context_length ?? raw.context_window ?? raw.max_context_length ?? topProvider?.context_length,
  );
  const maxOutputTokens = positiveNumber(
    raw.max_output_tokens ??
      raw.max_completion_tokens ??
      topProvider?.max_output_tokens ??
      topProvider?.max_completion_tokens,
  );

  const inputModalities = Array.isArray(architecture?.input_modalities)
    ? architecture.input_modalities.filter((item): item is string => typeof item === 'string')
    : undefined;

  let supportsTools: boolean | undefined;
  if (Array.isArray(raw.supported_parameters)) {
    const parameters = raw.supported_parameters.filter((item): item is string => typeof item === 'string');
    supportsTools = parameters.includes('tools') || parameters.includes('tool_choice');
  }
  const reasoningEfforts = Array.isArray(raw.reasoning_efforts)
    ? raw.reasoning_efforts.filter((item): item is string => typeof item === 'string')
    : undefined;

  let inputPricePerMillion: number | undefined;
  let outputPricePerMillion: number | undefined;
  if (preset === 'openrouter' && pricing) {
    const prompt = toNumber(pricing.prompt);
    const completion = toNumber(pricing.completion);
    if (prompt !== undefined) inputPricePerMillion = prompt * 1_000_000;
    if (completion !== undefined) outputPricePerMillion = completion * 1_000_000;
  }

  return {
    id,
    displayName: typeof raw.name === 'string' && raw.name ? raw.name : undefined,
    ...(contextWindow ? { contextWindow } : {}),
    ...(maxOutputTokens ? { maxOutputTokens } : {}),
    ...(inputModalities ? { inputModalities } : {}),
    ...(supportsTools !== undefined ? { supportsTools } : {}),
    ...(reasoningEfforts ? { reasoningEfforts } : {}),
    ...(inputPricePerMillion !== undefined ? { inputPricePerMillion } : {}),
    ...(outputPricePerMillion !== undefined ? { outputPricePerMillion } : {}),
  };
}

export async function listOpenAiModels(
  config: ProviderRuntimeConfig,
  signal?: AbortSignal,
): Promise<ProviderModelInfo[]> {
  const client = createHttpClient(config.proxyUrl);
  try {
    const url = endpoint(config.baseUrl, 'models');
    const payload = await fetchJson(
      client,
      url,
      {
        method: 'GET',
        headers: buildHeaders(config, 'application/json'),
      },
      signal,
    );
    let items: unknown[] = [];
    if (Array.isArray(payload)) items = payload;
    else if (isRecord(payload)) {
      if (Array.isArray(payload.data)) items = payload.data;
      else if (Array.isArray(payload.models)) items = payload.models;
    }
    const seen = new Set<string>();
    const models: ProviderModelInfo[] = [];
    for (const item of items) {
      const model = transformModel(item, config.preset);
      if (!model || seen.has(model.id)) continue;
      seen.add(model.id);
      models.push(model);
    }
    return models.sort((left, right) => left.id.localeCompare(right.id));
  } catch (error) {
    throw normalizeProviderError(error, 'Model list request');
  } finally {
    await client.close();
  }
}
