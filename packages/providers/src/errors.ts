import { isAbortError, parseRetryAfter } from '@rumecode/shared';

export type ProviderErrorCode =
  | 'auth'
  | 'rate_limit'
  | 'insufficient_credits'
  | 'model_not_found'
  | 'bad_request'
  | 'server'
  | 'network'
  | 'timeout'
  | 'aborted'
  | 'invalid_response'
  | 'unsupported'
  | 'unknown';

export class ProviderError extends Error {
  readonly code: ProviderErrorCode;
  readonly status: number | null;
  readonly retryable: boolean;
  readonly retryAfterMs: number | null;
  readonly providerCode: string | null;
  readonly details: string | null;

  constructor(input: {
    message: string;
    code?: ProviderErrorCode;
    status?: number | null;
    retryable?: boolean;
    retryAfterMs?: number | null;
    providerCode?: string | null;
    details?: string | null;
    cause?: unknown;
  }) {
    super(input.message, { cause: input.cause });
    this.name = 'ProviderError';
    this.code = input.code ?? 'unknown';
    this.status = input.status ?? null;
    this.retryable = input.retryable ?? false;
    this.retryAfterMs = input.retryAfterMs ?? null;
    this.providerCode = input.providerCode ?? null;
    this.details = input.details ?? null;
  }
}

export function statusToProviderError(
  status: number,
  responseText: string,
  responseHeaders: Headers,
  providerCode: string | null,
  providerMessage: string | null,
): ProviderError {
  const details = responseText.slice(0, 16_000);
  const retryAfterMs = parseRetryAfter(responseHeaders.get('retry-after'));
  const code = providerCode?.toLowerCase() ?? '';
  const message = providerMessage || details || `Provider returned HTTP ${status}`;

  let errorCode: ProviderErrorCode;
  let retryable = false;

  if (status === 401 || status === 403) {
    errorCode = code.includes('credit') || code.includes('billing') ? 'insufficient_credits' : 'auth';
  } else if (status === 402) {
    errorCode = 'insufficient_credits';
  } else if (status === 404) {
    errorCode = 'model_not_found';
  } else if (status === 408) {
    errorCode = 'timeout';
    retryable = true;
  } else if (status === 429) {
    errorCode = code.includes('credit') || code.includes('quota') ? 'insufficient_credits' : 'rate_limit';
    retryable = !code.includes('monthly') && !code.includes('billing');
  } else if (status === 400 || status === 422) {
    errorCode = 'bad_request';
  } else if (status >= 500) {
    errorCode = 'server';
    retryable = true;
  } else {
    errorCode = 'unknown';
  }

  return new ProviderError({
    message,
    code: errorCode,
    status,
    retryable,
    retryAfterMs,
    providerCode,
    details,
  });
}

export function normalizeProviderError(error: unknown, label = 'Provider request'): ProviderError {
  if (error instanceof ProviderError) return error;
  if (isAbortError(error)) {
    return new ProviderError({
      message: `${label} was aborted`,
      code: 'aborted',
      retryable: false,
      cause: error,
    });
  }
  if (error instanceof Error) {
    const cause = (error as Error & { cause?: unknown }).cause;
    const causeText = cause instanceof Error ? error.message : '';
    const message = causeText && causeText !== error.message ? `${error.message}: ${causeText}` : error.message;
    if (/timeout|timed out/i.test(message)) {
      return new ProviderError({
        message: `${label} timed out`,
        code: 'timeout',
        retryable: true,
        cause: error,
      });
    }
    return new ProviderError({
      message: `${label} failed: ${message}`,
      code: 'network',
      retryable: true,
      cause: error,
    });
  }
  return new ProviderError({
    message: `${label} failed: ${String(error)}`,
    code: 'unknown',
    retryable: false,
    cause: error,
  });
}

export function providerErrorPayload(error: ProviderError): {
  code: ProviderErrorCode;
  message: string;
  status: number | null;
  retryable: boolean;
  retryAfterMs: number | null;
  providerCode: string | null;
  details: string | null;
} {
  return {
    code: error.code,
    message: error.message,
    status: error.status,
    retryable: error.retryable,
    retryAfterMs: error.retryAfterMs,
    providerCode: error.providerCode,
    details: error.details,
  };
}
