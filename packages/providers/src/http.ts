import { MAX_PROVIDER_ERROR_CHARS } from '@rumecode/shared';
import { ProxyAgent } from 'undici';
import { ProviderError, normalizeProviderError, statusToProviderError } from './errors';

export type ProviderFetch = (
  input: string | URL,
  init?: RequestInit & { dispatcher?: ProxyAgent },
) => Promise<Response>;

export interface HttpClient {
  fetch: ProviderFetch;
  close: () => Promise<void>;
}

export function createHttpClient(proxyUrl: string | null): HttpClient {
  if (!proxyUrl) {
    return {
      fetch: globalThis.fetch.bind(globalThis) as unknown as ProviderFetch,
      close: async () => {},
    };
  }

  let url: URL;
  try {
    url = new URL(proxyUrl);
  } catch {
    throw new ProviderError({
      message: 'The configured proxy URL is invalid',
      code: 'bad_request',
    });
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new ProviderError({
      message: 'The proxy URL must use http or https',
      code: 'bad_request',
    });
  }

  const dispatcher = new ProxyAgent({ uri: proxyUrl });
  const proxyFetch = globalThis.fetch.bind(globalThis) as unknown as (
    input: string | URL,
    init?: RequestInit & { dispatcher?: ProxyAgent },
  ) => Promise<Response>;

  return {
    fetch: (input, init) => proxyFetch(input, { ...init, dispatcher }),
    close: async () => {
      await dispatcher.close();
    },
  };
}

export interface RequestSignal {
  signal: AbortSignal;
  timedOut: () => boolean;
  cleanup: () => void;
}

export function createRequestSignal(
  parent: AbortSignal | undefined,
  timeoutMs: number,
): RequestSignal {
  const controller = new AbortController();
  let timedOut = false;

  const onParentAbort = () => {
    controller.abort(parent?.reason);
  };
  if (parent) {
    if (parent.aborted) controller.abort(parent.reason);
    else parent.addEventListener('abort', onParentAbort, { once: true });
  }

  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, Math.max(1000, timeoutMs));

  return {
    signal: controller.signal,
    timedOut: () => timedOut,
    cleanup: () => {
      clearTimeout(timer);
      parent?.removeEventListener('abort', onParentAbort);
    },
  };
}

export async function readTextLimited(response: Response, limit = MAX_PROVIDER_ERROR_CHARS): Promise<string> {
  if (!response.body) return '';
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let output = '';
  try {
    while (output.length < limit) {
      const { value, done } = await reader.read();
      if (done) break;
      output += decoder.decode(value, { stream: true });
    }
    output += decoder.decode();
  } finally {
    try {
      await reader.cancel();
    } catch {
      // The body may already be closed.
    }
    reader.releaseLock();
  }
  return output.slice(0, limit);
}

function extractProviderError(
  body: string,
): { message: string | null; code: string | null } {
  let message: string | null = null;
  let code: string | null = null;
  try {
    const parsed: unknown = JSON.parse(body);
    if (parsed && typeof parsed === 'object') {
      const object = parsed as Record<string, unknown>;
      const error = object.error;
      if (error && typeof error === 'object') {
        const errorObject = error as Record<string, unknown>;
        if (typeof errorObject.message === 'string') message = errorObject.message;
        if (typeof errorObject.code === 'string') code = errorObject.code;
        else if (typeof errorObject.type === 'string') code = errorObject.type;
      } else if (typeof error === 'string') {
        message = error;
      }
      if (!message && typeof object.message === 'string') message = object.message;
      if (!code && typeof object.code === 'string') code = object.code;
    }
  } catch {
    // Plain text or HTML error body.
  }
  if (!message && body.trim()) message = body.trim().slice(0, 1000);
  return { message, code };
}

export async function throwForProviderResponse(response: Response): Promise<never> {
  const text = await readTextLimited(response);
  const extracted = extractProviderError(text);
  throw statusToProviderError(
    response.status,
    text,
    response.headers,
    extracted.code,
    extracted.message,
  );
}

export async function fetchJson(
  client: HttpClient,
  url: string,
  init: RequestInit & { timeoutMs?: number },
  parentSignal?: AbortSignal,
): Promise<unknown> {
  const requestSignal = createRequestSignal(parentSignal, init.timeoutMs ?? 30_000);
  try {
    const response = await client.fetch(url, {
      ...init,
      signal: requestSignal.signal,
    });
    if (!response.ok) await throwForProviderResponse(response);
    const text = await response.text();
    try {
      return JSON.parse(text) as unknown;
    } catch (error) {
      throw new ProviderError({
        message: 'The provider returned a non-JSON response',
        code: 'invalid_response',
        status: response.status,
        details: text.slice(0, 4000),
        cause: error,
      });
    }
  } catch (error) {
    if (requestSignal.timedOut()) {
      throw new ProviderError({
        message: 'The provider request timed out',
        code: 'timeout',
        retryable: true,
      });
    }
    throw normalizeProviderError(error);
  } finally {
    requestSignal.cleanup();
  }
}

export function isJsonResponse(response: Response): boolean {
  return (response.headers.get('content-type') ?? '').toLowerCase().includes('application/json');
}

export function parseDataUrl(url: string): { mime: string; dataBase64: string } | null {
  const match = /^data:([^;,]+);base64,(.*)$/s.exec(url);
  if (!match) return null;
  return { mime: match[1] ?? 'image/png', dataBase64: match[2] ?? '' };
}
