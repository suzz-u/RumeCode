import {
  createId,
  isRecord,
  type JsonObject,
  type JsonValue,
  type ProviderContentPart,
  type ProviderFinishReason,
  type ProviderMessage,
  type ProviderModelInfo,
  type ProviderRuntimeConfig,
  type ProviderStreamEvent,
  type ProviderStreamRequest,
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

function endpoint(baseUrl: string, model: string, action: string, stream: boolean): string {
  const base = baseUrl.replace(/\/+$/, '');
  const modelId = model.startsWith('models/') ? model.slice('models/'.length) : model;
  const method = action === 'stream' ? 'streamGenerateContent' : 'generateContent';
  const suffix = `/models/${encodeURIComponent(modelId)}:${method}${stream ? '?alt=sse' : ''}`;
  return base.endsWith('/models') ? `${base}${suffix.slice('/models'.length)}` : `${base}${suffix}`;
}

function buildHeaders(config: ProviderRuntimeConfig, accept: string): Record<string, string> {
  const headers: Record<string, string> = {
    accept,
    'content-type': 'application/json',
    'user-agent': 'RumeCode/0.1.0-alpha',
  };
  if (config.apiKey) headers['x-goog-api-key'] = config.apiKey;
  return { ...headers, ...config.customHeaders };
}

function textFromContent(content: string | ProviderContentPart[]): string {
  if (typeof content === 'string') return content;
  return content
    .filter((part): part is { type: 'text'; text: string } => part.type === 'text')
    .map((part) => part.text)
    .join('\n');
}

function pushGeminiParts(
  contents: { role: 'user' | 'model'; parts: Record<string, unknown>[] }[],
  role: 'user' | 'model',
  parts: Record<string, unknown>[],
): void {
  if (parts.length === 0) return;
  const last = contents[contents.length - 1];
  if (last && last.role === role) last.parts.push(...parts);
  else contents.push({ role, parts: [...parts] });
}

function convertMessages(messages: ProviderMessage[]): {
  system: string | undefined;
  contents: { role: 'user' | 'model'; parts: Record<string, unknown>[] }[];
} {
  const systemParts: string[] = [];
  const contents: { role: 'user' | 'model'; parts: Record<string, unknown>[] }[] = [];

  for (const message of messages) {
    if (message.role === 'system') {
      const text = textFromContent(message.content);
      if (text.trim()) systemParts.push(text);
      continue;
    }
    if (message.role === 'user') {
      const parts: Record<string, unknown>[] = [];
      if (typeof message.content === 'string') {
        if (message.content) parts.push({ text: message.content });
      } else {
        for (const part of message.content) {
          if (part.type === 'text') {
            if (part.text) parts.push({ text: part.text });
          } else {
            parts.push({
              inlineData: {
                mimeType: part.mime,
                data: part.dataBase64,
              },
            });
          }
        }
      }
      pushGeminiParts(contents, 'user', parts);
      continue;
    }
    if (message.role === 'assistant') {
      const parts: Record<string, unknown>[] = [];
      if (message.content) parts.push({ text: message.content });
      for (const call of message.toolCalls ?? []) {
        parts.push({
          functionCall: {
            name: call.name,
            args: isRecord(call.arguments) ? call.arguments : { value: call.arguments ?? null },
          },
        });
      }
      pushGeminiParts(contents, 'model', parts);
      continue;
    }
    pushGeminiParts(contents, 'user', [
      {
        functionResponse: {
          name: message.name,
          response: { content: message.content },
        },
      },
    ]);
  }

  if (contents.length === 0) {
    contents.push({ role: 'user', parts: [{ text: 'Continue.' }] });
  } else if (contents[0]?.role !== 'user') {
    contents.unshift({ role: 'user', parts: [{ text: 'Continue.' }] });
  }
  return {
    system: systemParts.length > 0 ? systemParts.join('\n\n') : undefined,
    contents,
  };
}

const ALLOWED_SCHEMA_KEYS = new Set([
  'type',
  'format',
  'description',
  'nullable',
  'enum',
  'properties',
  'required',
  'items',
  'minItems',
  'maxItems',
  'minimum',
  'maximum',
  'minLength',
  'maxLength',
  'pattern',
]);

function sanitizeSchema(value: unknown, depth = 0): JsonValue {
  if (depth > 12) return { type: 'string' };
  if (Array.isArray(value)) return value.map((item) => sanitizeSchema(item, depth + 1));
  if (!isRecord(value)) return value as JsonValue;

  const output: JsonObject = {};
  for (const [key, child] of Object.entries(value)) {
    if (!ALLOWED_SCHEMA_KEYS.has(key)) continue;
    if (key === 'properties' && isRecord(child)) {
      const properties: JsonObject = {};
      for (const [name, property] of Object.entries(child)) {
        properties[name] = sanitizeSchema(property, depth + 1);
      }
      output.properties = properties;
      continue;
    }
    if (key === 'required' && Array.isArray(child)) {
      output.required = child.filter((item): item is string => typeof item === 'string');
      continue;
    }
    if (key === 'enum' && Array.isArray(child)) {
      output.enum = child.filter(
        (item): item is JsonValue =>
          item === null ||
          typeof item === 'string' ||
          typeof item === 'number' ||
          typeof item === 'boolean',
      );
      continue;
    }
    if (key === 'items') {
      output.items = sanitizeSchema(child, depth + 1);
      continue;
    }
    if (
      typeof child === 'string' ||
      typeof child === 'number' ||
      typeof child === 'boolean' ||
      child === null
    ) {
      output[key] = child;
    }
  }
  return output;
}

function thinkingBudget(reasoningEffort: string | null | undefined): number | null {
  if (!reasoningEffort) return null;
  switch (reasoningEffort) {
    case 'none':
      return 0;
    case 'minimal':
      return 512;
    case 'low':
      return 1024;
    case 'medium':
      return 4096;
    case 'high':
      return 8192;
    case 'max':
      return 16_384;
    default:
      return null;
  }
}

function buildRequestBody(request: ProviderStreamRequest): Record<string, unknown> {
  const converted = convertMessages(request.messages);
  const body: Record<string, unknown> = {
    contents: converted.contents,
  };
  if (converted.system) body.systemInstruction = { parts: [{ text: converted.system }] };
  if (request.tools && request.tools.length > 0) {
    body.tools = [
      {
        functionDeclarations: request.tools.map((tool) => ({
          name: tool.name,
          description: tool.description,
          parameters: sanitizeSchema(tool.parameters),
        })),
      },
    ];
  }
  const generationConfig: Record<string, unknown> = {};
  if (request.temperature !== undefined) generationConfig.temperature = request.temperature;
  if (request.topP !== undefined) generationConfig.topP = request.topP;
  if (request.maxOutputTokens !== undefined) {
    generationConfig.maxOutputTokens = request.maxOutputTokens;
  }
  const budget = thinkingBudget(request.reasoningEffort);
  if (budget !== null) {
    generationConfig.thinkingConfig = {
      thinkingBudget: budget,
      includeThoughts: true,
    };
  }
  if (Object.keys(generationConfig).length > 0) body.generationConfig = generationConfig;
  return body;
}

function mapFinishReason(reason: unknown): ProviderFinishReason {
  if (typeof reason !== 'string') return 'unknown';
  switch (reason.toUpperCase()) {
    case 'STOP':
    case 'FINISH_REASON_UNSPECIFIED':
      return 'stop';
    case 'MAX_TOKENS':
      return 'length';
    case 'SAFETY':
    case 'RECITATION':
    case 'BLOCKLIST':
    case 'PROHIBITED_CONTENT':
    case 'SPII':
      return 'content_filter';
    case 'MALFORMED_FUNCTION_CALL':
      return 'tool_calls';
    default:
      return 'unknown';
  }
}

function extractUsage(value: unknown): UsageInfo | null {
  if (!isRecord(value)) return null;
  const prompt = value.promptTokenCount;
  const candidates = value.candidatesTokenCount;
  const thoughts = value.thoughtsTokenCount;
  const cached = value.cachedContentTokenCount;
  if (typeof prompt !== 'number' && typeof candidates !== 'number') return null;
  return {
    inputTokens: typeof prompt === 'number' ? Math.max(0, prompt) : 0,
    outputTokens:
      (typeof candidates === 'number' ? Math.max(0, candidates) : 0) +
      (typeof thoughts === 'number' ? Math.max(0, thoughts) : 0),
    ...(typeof cached === 'number' ? { cachedTokens: Math.max(0, cached) } : {}),
  };
}

function errorFromGeminiPayload(errorValue: unknown): ProviderError {
  let message = 'Gemini returned an error';
  let status: string | null = null;
  if (isRecord(errorValue)) {
    if (typeof errorValue.message === 'string') message = errorValue.message;
    if (typeof errorValue.status === 'string') status = errorValue.status;
  }
  const lower = `${status ?? ''} ${message}`.toLowerCase();
  let code: ProviderError['code'] = 'unknown';
  let retryable = false;
  if (lower.includes('resource_exhausted') || lower.includes('quota') || lower.includes('rate')) {
    code = 'rate_limit';
    retryable = true;
  } else if (lower.includes('unauthenticated') || lower.includes('api key') || lower.includes('permission')) {
    code = 'auth';
  } else if (lower.includes('not_found') || lower.includes('model')) {
    code = 'model_not_found';
  } else if (lower.includes('invalid_argument')) {
    code = 'bad_request';
  } else if (lower.includes('unavailable') || lower.includes('internal')) {
    code = 'server';
    retryable = true;
  }
  return new ProviderError({
    message,
    code,
    retryable,
    providerCode: status,
    details: JSON.stringify(errorValue).slice(0, 4000),
  });
}

function partsToEvents(
  parts: unknown,
  toolCalls: ToolCall[],
): ProviderStreamEvent[] {
  const events: ProviderStreamEvent[] = [];
  if (!Array.isArray(parts)) return events;
  for (const part of parts) {
    if (!isRecord(part)) continue;
    if (typeof part.text === 'string' && part.text) {
      if (part.thought === true) events.push({ type: 'reasoning', delta: part.text });
      else events.push({ type: 'text', delta: part.text });
    }
    if (isRecord(part.functionCall) && typeof part.functionCall.name === 'string') {
      toolCalls.push({
        id: createId('call'),
        name: part.functionCall.name,
        arguments: isRecord(part.functionCall.args) ? part.functionCall.args : {},
      });
    }
  }
  return events;
}

function eventsFromJson(payload: unknown): ProviderStreamEvent[] {
  if (!isRecord(payload)) {
    throw new ProviderError({
      message: 'Gemini returned an unexpected response',
      code: 'invalid_response',
    });
  }
  if (payload.error !== undefined) throw errorFromGeminiPayload(payload.error);
  const events: ProviderStreamEvent[] = [];
  const calls: ToolCall[] = [];
  const candidates = Array.isArray(payload.candidates) ? payload.candidates : [];
  const candidate = candidates.length > 0 && isRecord(candidates[0]) ? candidates[0] : null;
  const content = candidate && isRecord(candidate.content) ? candidate.content : null;
  events.push(...partsToEvents(content?.parts, calls));
  if (calls.length > 0) events.push({ type: 'tool_calls', calls });
  const usage = extractUsage(payload.usageMetadata);
  if (usage) events.push({ type: 'usage', usage });
  const finish = candidate ? mapFinishReason(candidate.finishReason) : 'stop';
  events.push({
    type: 'finish',
    reason: calls.length > 0 ? 'tool_calls' : finish,
  });
  return events;
}

export async function* streamGemini(
  config: ProviderRuntimeConfig,
  request: ProviderStreamRequest,
): AsyncGenerator<ProviderStreamEvent> {
  const client = createHttpClient(config.proxyUrl);
  const requestSignal = createRequestSignal(request.signal, request.timeoutMs ?? 120_000);
  const stream = request.stream ?? true;
  const url = endpoint(config.baseUrl, request.model, stream ? 'stream' : 'generate', stream);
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

    const calls: ToolCall[] = [];
    let finishReason: ProviderFinishReason = 'unknown';
    let usage: UsageInfo | null = null;

    for await (const sse of parseSseStream(response.body)) {
      const data = sse.data.trim();
      if (!data) continue;
      let payload: unknown;
      try {
        payload = JSON.parse(data);
      } catch (error) {
        throw new ProviderError({
          message: 'Gemini sent an invalid streaming event',
          code: 'invalid_response',
          details: data.slice(0, 2000),
          cause: error,
        });
      }
      if (!isRecord(payload)) continue;
      if (payload.error !== undefined) throw errorFromGeminiPayload(payload.error);

      const chunkUsage = extractUsage(payload.usageMetadata);
      if (chunkUsage) usage = chunkUsage;

      const candidates = Array.isArray(payload.candidates) ? payload.candidates : [];
      const candidate = candidates.length > 0 && isRecord(candidates[0]) ? candidates[0] : null;
      if (candidate) {
        const content = isRecord(candidate.content) ? candidate.content : null;
        for (const event of partsToEvents(content?.parts, calls)) yield event;
        if (candidate.finishReason !== undefined) {
          finishReason = mapFinishReason(candidate.finishReason);
        }
      }
      const feedback = isRecord(payload.promptFeedback) ? payload.promptFeedback : null;
      if (feedback && typeof feedback.blockReason === 'string') {
        finishReason = 'content_filter';
      }
    }

    if (calls.length > 0) {
      yield { type: 'tool_calls', calls };
      finishReason = 'tool_calls';
    }
    if (usage) yield { type: 'usage', usage };
    yield { type: 'finish', reason: finishReason };
  } catch (error) {
    if (requestSignal.timedOut() && !(error instanceof ProviderError)) {
      throw new ProviderError({
        message: 'The Gemini stream timed out',
        code: 'timeout',
        retryable: true,
        cause: error,
      });
    }
    throw normalizeProviderError(error, 'Gemini request');
  } finally {
    requestSignal.cleanup();
    await client.close();
  }
}

function positiveNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : undefined;
}

export async function listGeminiModels(
  config: ProviderRuntimeConfig,
  signal?: AbortSignal,
): Promise<ProviderModelInfo[]> {
  const client = createHttpClient(config.proxyUrl);
  const headers = buildHeaders(config, 'application/json');
  try {
    const models: ProviderModelInfo[] = [];
    const seen = new Set<string>();
    let pageToken: string | null = null;
    for (let page = 0; page < 5; page += 1) {
      const base = config.baseUrl.replace(/\/+$/, '');
      const url = new URL(`${base}/models`);
      url.searchParams.set('pageSize', '1000');
      if (pageToken) url.searchParams.set('pageToken', pageToken);
      const payload = await fetchJson(client, url.toString(), { method: 'GET', headers }, signal);
      if (!isRecord(payload) || !Array.isArray(payload.models)) break;
      for (const raw of payload.models) {
        if (!isRecord(raw) || typeof raw.name !== 'string') continue;
        const methods = Array.isArray(raw.supportedGenerationMethods)
          ? raw.supportedGenerationMethods.filter((item): item is string => typeof item === 'string')
          : null;
        if (methods && !methods.includes('generateContent')) continue;
        const id = raw.name.startsWith('models/') ? raw.name.slice('models/'.length) : raw.name;
        if (!id || seen.has(id)) continue;
        seen.add(id);
        const contextWindow = positiveNumber(raw.inputTokenLimit);
        const maxOutputTokens = positiveNumber(raw.outputTokenLimit);
        models.push({
          id,
          displayName: typeof raw.displayName === 'string' && raw.displayName ? raw.displayName : undefined,
          ...(contextWindow ? { contextWindow } : {}),
          ...(maxOutputTokens ? { maxOutputTokens } : {}),
        });
      }
      pageToken = typeof payload.nextPageToken === 'string' ? payload.nextPageToken : null;
      if (!pageToken) break;
    }
    return models.sort((left, right) => left.id.localeCompare(right.id));
  } catch (error) {
    throw normalizeProviderError(error, 'Gemini model list request');
  } finally {
    await client.close();
  }
}
