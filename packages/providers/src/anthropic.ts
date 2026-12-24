import {
  createId,
  isRecord,
  type ProviderContentPart,
  type ProviderFinishReason,
  type ProviderMessage,
  type ProviderModelInfo,
  type ProviderStreamEvent,
  type ProviderStreamRequest,
  type ProviderTool,
  type ToolCall,
  type UsageInfo,
  type ProviderRuntimeConfig,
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

const ANTHROPIC_VERSION = '2023-06-01';

function endpoint(baseUrl: string, suffix: string): string {
  const base = baseUrl.replace(/\/+$/, '');
  return base.endsWith(`/${suffix}`) ? base : `${base}/${suffix}`;
}

function buildHeaders(config: ProviderRuntimeConfig, accept: string): Record<string, string> {
  const headers: Record<string, string> = {
    accept,
    'content-type': 'application/json',
    'anthropic-version': ANTHROPIC_VERSION,
    'user-agent': 'RumeCode/0.1.0-alpha',
  };
  if (config.apiKey) headers['x-api-key'] = config.apiKey;
  return { ...headers, ...config.customHeaders };
}

function textFromContent(content: string | ProviderContentPart[]): string {
  if (typeof content === 'string') return content;
  return content
    .filter((part): part is { type: 'text'; text: string } => part.type === 'text')
    .map((part) => part.text)
    .join('\n');
}

function pushAnthropicBlocks(
  messages: { role: 'user' | 'assistant'; content: Record<string, unknown>[] }[],
  role: 'user' | 'assistant',
  blocks: Record<string, unknown>[],
): void {
  if (blocks.length === 0) return;
  const last = messages[messages.length - 1];
  if (last && last.role === role) {
    last.content.push(...blocks);
  } else {
    messages.push({ role, content: [...blocks] });
  }
}

function convertMessages(messages: ProviderMessage[]): {
  system: string | undefined;
  messages: { role: 'user' | 'assistant'; content: Record<string, unknown>[] }[];
} {
  const systemParts: string[] = [];
  const output: { role: 'user' | 'assistant'; content: Record<string, unknown>[] }[] = [];

  for (const message of messages) {
    if (message.role === 'system') {
      const text = textFromContent(message.content);
      if (text.trim()) systemParts.push(text);
      continue;
    }
    if (message.role === 'user') {
      const blocks: Record<string, unknown>[] = [];
      if (typeof message.content === 'string') {
        if (message.content) blocks.push({ type: 'text', text: message.content });
      } else {
        for (const part of message.content) {
          if (part.type === 'text') {
            if (part.text) blocks.push({ type: 'text', text: part.text });
          } else {
            blocks.push({
              type: 'image',
              source: {
                type: 'base64',
                media_type: part.mime,
                data: part.dataBase64,
              },
            });
          }
        }
      }
      pushAnthropicBlocks(output, 'user', blocks);
      continue;
    }
    if (message.role === 'assistant') {
      const blocks: Record<string, unknown>[] = [];
      if (message.content) blocks.push({ type: 'text', text: message.content });
      for (const call of message.toolCalls ?? []) {
        blocks.push({
          type: 'tool_use',
          id: call.id,
          name: call.name,
          input: isRecord(call.arguments) ? call.arguments : { value: call.arguments ?? null },
        });
      }
      pushAnthropicBlocks(output, 'assistant', blocks);
      continue;
    }
    pushAnthropicBlocks(output, 'user', [
      {
        type: 'tool_result',
        tool_use_id: message.toolCallId,
        content: message.content,
      },
    ]);
  }

  if (output.length === 0) {
    output.push({ role: 'user', content: [{ type: 'text', text: 'Continue.' }] });
  } else if (output[0]?.role !== 'user') {
    output.unshift({ role: 'user', content: [{ type: 'text', text: 'Continue.' }] });
  }

  return {
    system: systemParts.length > 0 ? systemParts.join('\n\n') : undefined,
    messages: output,
  };
}

function mapStopReason(reason: unknown): ProviderFinishReason {
  if (typeof reason !== 'string') return 'unknown';
  switch (reason) {
    case 'end_turn':
    case 'stop_sequence':
    case 'pause_turn':
      return 'stop';
    case 'max_tokens':
      return 'length';
    case 'tool_use':
      return 'tool_calls';
    case 'refusal':
      return 'content_filter';
    default:
      return 'unknown';
  }
}

function thinkingBudget(reasoningEffort: string | null | undefined, maxTokens: number): number | null {
  if (!reasoningEffort || reasoningEffort === 'none') return null;
  const wanted =
    reasoningEffort === 'max'
      ? 16_384
      : reasoningEffort === 'high'
        ? 8192
        : reasoningEffort === 'medium'
          ? 4096
          : 1024;
  if (maxTokens <= 1024) return null;
  const budget = Math.min(wanted, maxTokens - 1024);
  return budget >= 1024 ? budget : null;
}

function buildRequestBody(
  request: ProviderStreamRequest,
): Record<string, unknown> {
  const converted = convertMessages(request.messages);
  const maxTokens = Math.max(1, request.maxOutputTokens ?? 4096);
  const body: Record<string, unknown> = {
    model: request.model,
    max_tokens: maxTokens,
    messages: converted.messages,
    stream: request.stream ?? true,
  };
  if (converted.system) body.system = converted.system;
  if (request.tools && request.tools.length > 0) {
    body.tools = request.tools.map((tool: ProviderTool) => ({
      name: tool.name,
      description: tool.description,
      input_schema: tool.parameters,
    }));
  }
  const budget = thinkingBudget(request.reasoningEffort, maxTokens);
  if (budget !== null) {
    body.thinking = { type: 'enabled', budget_tokens: budget };
    body.temperature = 1;
  } else {
    if (request.temperature !== undefined) body.temperature = request.temperature;
    if (request.topP !== undefined) body.top_p = request.topP;
  }
  return body;
}

function parseUsage(
  value: unknown,
  current: { inputTokens: number; outputTokens: number; cachedTokens: number },
): void {
  if (!isRecord(value)) return;
  if (typeof value.input_tokens === 'number') {
    const cacheRead = typeof value.cache_read_input_tokens === 'number' ? value.cache_read_input_tokens : 0;
    const cacheCreation =
      typeof value.cache_creation_input_tokens === 'number' ? value.cache_creation_input_tokens : 0;
    current.inputTokens = Math.max(0, value.input_tokens + cacheRead + cacheCreation);
    current.cachedTokens = Math.max(0, cacheRead);
  }
  if (typeof value.output_tokens === 'number') {
    current.outputTokens = Math.max(0, value.output_tokens);
  }
}

function errorFromAnthropicPayload(errorValue: unknown): ProviderError {
  let message = 'Anthropic returned an error';
  let type: string | null = null;
  if (isRecord(errorValue)) {
    if (typeof errorValue.message === 'string') message = errorValue.message;
    if (typeof errorValue.type === 'string') type = errorValue.type;
  }
  const lower = `${type ?? ''} ${message}`.toLowerCase();
  let code: ProviderError['code'] = 'unknown';
  let retryable = false;
  if (lower.includes('overloaded') || lower.includes('api_error') || lower.includes('server')) {
    code = 'server';
    retryable = true;
  } else if (lower.includes('rate_limit')) {
    code = 'rate_limit';
    retryable = true;
  } else if (lower.includes('authentication') || lower.includes('permission')) {
    code = 'auth';
  } else if (lower.includes('not_found')) {
    code = 'model_not_found';
  } else if (lower.includes('invalid_request')) {
    code = 'bad_request';
  } else if (lower.includes('billing') || lower.includes('credit')) {
    code = 'insufficient_credits';
  }
  return new ProviderError({
    message,
    code,
    retryable,
    providerCode: type,
    details: JSON.stringify(errorValue).slice(0, 4000),
  });
}

function parseToolInput(raw: string): unknown {
  const trimmed = raw.trim();
  if (!trimmed) return {};
  try {
    return JSON.parse(trimmed) as unknown;
  } catch {
    return raw;
  }
}

interface ToolAccumulator {
  id: string;
  name: string;
  json: string;
}

function eventsFromJson(payload: unknown): ProviderStreamEvent[] {
  if (!isRecord(payload)) {
    throw new ProviderError({
      message: 'Anthropic returned an unexpected response',
      code: 'invalid_response',
    });
  }
  if (payload.type === 'error') throw errorFromAnthropicPayload(payload.error);
  const events: ProviderStreamEvent[] = [];
  const content = Array.isArray(payload.content) ? payload.content : [];
  const calls: ToolCall[] = [];
  for (const block of content) {
    if (!isRecord(block)) continue;
    if (block.type === 'text' && typeof block.text === 'string' && block.text) {
      events.push({ type: 'text', delta: block.text });
    } else if (block.type === 'thinking' && typeof block.thinking === 'string' && block.thinking) {
      events.push({ type: 'reasoning', delta: block.thinking });
    } else if (block.type === 'tool_use' && typeof block.name === 'string') {
      calls.push({
        id: typeof block.id === 'string' && block.id ? block.id : createId('call'),
        name: block.name,
        arguments: isRecord(block.input) ? block.input : {},
      });
    }
  }
  if (calls.length > 0) events.push({ type: 'tool_calls', calls });
  const usage: UsageInfo | null = isRecord(payload.usage)
    ? {
        inputTokens: Math.max(
          0,
          (typeof payload.usage.input_tokens === 'number' ? payload.usage.input_tokens : 0) +
            (typeof payload.usage.cache_read_input_tokens === 'number'
              ? payload.usage.cache_read_input_tokens
              : 0) +
            (typeof payload.usage.cache_creation_input_tokens === 'number'
              ? payload.usage.cache_creation_input_tokens
              : 0),
        ),
        outputTokens:
          typeof payload.usage.output_tokens === 'number' ? Math.max(0, payload.usage.output_tokens) : 0,
        ...(typeof payload.usage.cache_read_input_tokens === 'number'
          ? { cachedTokens: Math.max(0, payload.usage.cache_read_input_tokens) }
          : {}),
      }
    : null;
  if (usage) events.push({ type: 'usage', usage });
  events.push({
    type: 'finish',
    reason: calls.length > 0 ? 'tool_calls' : mapStopReason(payload.stop_reason),
  });
  return events;
}

export async function* streamAnthropic(
  config: ProviderRuntimeConfig,
  request: ProviderStreamRequest,
): AsyncGenerator<ProviderStreamEvent> {
  const client = createHttpClient(config.proxyUrl);
  const requestSignal = createRequestSignal(request.signal, request.timeoutMs ?? 120_000);
  const url = endpoint(config.baseUrl, 'messages');
  const stream = request.stream ?? true;
  const headers = buildHeaders(config, stream ? 'text/event-stream' : 'application/json');

  try {
    const response = await client.fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify(buildRequestBody(request)),
      signal: requestSignal.signal,
    });
    if (!response.ok) await throwForProviderResponse(response);

    if (!stream || isJsonResponse(response) || !response.body) {
      const payload: unknown = await response.json();
      for (const event of eventsFromJson(payload)) yield event;
      return;
    }

    const toolBlocks = new Map<number, ToolAccumulator>();
    const usage = { inputTokens: 0, outputTokens: 0, cachedTokens: 0 };
    let finishReason: ProviderFinishReason = 'unknown';

    for await (const sse of parseSseStream(response.body)) {
      const data = sse.data.trim();
      if (!data) continue;
      let payload: unknown;
      try {
        payload = JSON.parse(data);
      } catch (error) {
        throw new ProviderError({
          message: 'Anthropic sent an invalid streaming event',
          code: 'invalid_response',
          details: data.slice(0, 2000),
          cause: error,
        });
      }
      if (!isRecord(payload)) continue;
      const type = typeof payload.type === 'string' ? payload.type : sse.event;

      if (type === 'error' || payload.error !== undefined) {
        throw errorFromAnthropicPayload(payload.error);
      }
      if (type === 'message_start') {
        const message = isRecord(payload.message) ? payload.message : null;
        if (message) parseUsage(message.usage, usage);
        continue;
      }
      if (type === 'content_block_start') {
        const index = typeof payload.index === 'number' ? payload.index : 0;
        const block = isRecord(payload.content_block) ? payload.content_block : null;
        if (!block) continue;
        if (block.type === 'tool_use' && typeof block.name === 'string') {
          toolBlocks.set(index, {
            id: typeof block.id === 'string' && block.id ? block.id : createId('call'),
            name: block.name,
            json: isRecord(block.input) && Object.keys(block.input).length > 0 ? JSON.stringify(block.input) : '',
          });
        } else if (block.type === 'text' && typeof block.text === 'string' && block.text) {
          yield { type: 'text', delta: block.text };
        } else if (block.type === 'thinking' && typeof block.thinking === 'string' && block.thinking) {
          yield { type: 'reasoning', delta: block.thinking };
        }
        continue;
      }
      if (type === 'content_block_delta') {
        const index = typeof payload.index === 'number' ? payload.index : 0;
        const delta = isRecord(payload.delta) ? payload.delta : null;
        if (!delta) continue;
        if (delta.type === 'text_delta' && typeof delta.text === 'string' && delta.text) {
          yield { type: 'text', delta: delta.text };
        } else if (delta.type === 'thinking_delta' && typeof delta.thinking === 'string' && delta.thinking) {
          yield { type: 'reasoning', delta: delta.thinking };
        } else if (delta.type === 'input_json_delta' && typeof delta.partial_json === 'string') {
          const current = toolBlocks.get(index) ?? {
            id: createId('call'),
            name: 'unknown_tool',
            json: '',
          };
          current.json += delta.partial_json;
          toolBlocks.set(index, current);
        }
        continue;
      }
      if (type === 'message_delta') {
        const delta = isRecord(payload.delta) ? payload.delta : null;
        if (delta?.stop_reason !== undefined) finishReason = mapStopReason(delta.stop_reason);
        parseUsage(payload.usage, usage);
        continue;
      }
      if (type === 'message_stop') break;
    }

    const calls: ToolCall[] = [...toolBlocks.entries()]
      .sort(([left], [right]) => left - right)
      .map(([, block]) => ({
        id: block.id,
        name: block.name,
        arguments: parseToolInput(block.json),
      }));
    if (calls.length > 0) {
      yield { type: 'tool_calls', calls };
      finishReason = 'tool_calls';
    }
    if (usage.inputTokens > 0 || usage.outputTokens > 0) {
      yield {
        type: 'usage',
        usage: {
          inputTokens: usage.inputTokens,
          outputTokens: usage.outputTokens,
          ...(usage.cachedTokens > 0 ? { cachedTokens: usage.cachedTokens } : {}),
        },
      };
    }
    yield { type: 'finish', reason: finishReason };
  } catch (error) {
    if (requestSignal.timedOut() && !(error instanceof ProviderError)) {
      throw new ProviderError({
        message: 'The Anthropic stream timed out',
        code: 'timeout',
        retryable: true,
        cause: error,
      });
    }
    throw normalizeProviderError(error, 'Anthropic request');
  } finally {
    requestSignal.cleanup();
    await client.close();
  }
}

function positiveNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : undefined;
}

export async function listAnthropicModels(
  config: ProviderRuntimeConfig,
  signal?: AbortSignal,
): Promise<ProviderModelInfo[]> {
  const client = createHttpClient(config.proxyUrl);
  const headers = buildHeaders(config, 'application/json');
  try {
    const models: ProviderModelInfo[] = [];
    const seen = new Set<string>();
    let afterId: string | null = null;
    for (let page = 0; page < 5; page += 1) {
      const base = endpoint(config.baseUrl, 'models');
      const url = new URL(base);
      url.searchParams.set('limit', '1000');
      if (afterId) url.searchParams.set('after_id', afterId);
      const payload = await fetchJson(
        client,
        url.toString(),
        { method: 'GET', headers },
        signal,
      );
      if (!isRecord(payload) || !Array.isArray(payload.data)) break;
      for (const raw of payload.data) {
        if (!isRecord(raw) || typeof raw.id !== 'string') continue;
        if (seen.has(raw.id)) continue;
        seen.add(raw.id);
        const contextWindow = positiveNumber(raw.max_input_tokens ?? raw.context_window);
        const maxOutputTokens = positiveNumber(raw.max_output_tokens ?? raw.max_tokens);
        models.push({
          id: raw.id,
          displayName:
            typeof raw.display_name === 'string' && raw.display_name ? raw.display_name : undefined,
          ...(contextWindow ? { contextWindow } : {}),
          ...(maxOutputTokens ? { maxOutputTokens } : {}),
        });
      }
      const hasMore = payload.has_more === true;
      afterId = typeof payload.last_id === 'string' ? payload.last_id : null;
      if (!hasMore || !afterId) break;
    }
    return models.sort((left, right) => left.id.localeCompare(right.id));
  } catch (error) {
    throw normalizeProviderError(error, 'Anthropic model list request');
  } finally {
    await client.close();
  }
}
