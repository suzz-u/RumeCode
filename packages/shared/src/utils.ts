export function createId(prefix?: string): string {
  const id = globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
  return prefix ? `${prefix}_${id}` : id;
}

export function trimSlashes(value: string): string {
  return value.replace(/\/+$/, '');
}

export function joinUrl(baseUrl: string, path: string): string {
  return `${trimSlashes(baseUrl)}/${path.replace(/^\/+/, '')}`;
}

export function normalizeBaseUrl(value: string): string {
  return trimSlashes(value.trim());
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function parseJsonObject(value: string): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(value);
    return isRecord(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

export function parseJsonArray<T = unknown>(value: string | null | undefined): T[] {
  if (!value) return [];
  try {
    const parsed: unknown = JSON.parse(value);
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
}

export function parseJsonValue<T>(value: string | null | undefined, fallback: T): T {
  if (value === null || value === undefined) return fallback;
  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
}

export function safeJsonStringify(value: unknown): string {
  try {
    return JSON.stringify(value);
  } catch {
    return 'null';
  }
}

export function truncateText(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  return `${text.slice(0, Math.max(0, maxChars - 20))}\n… [truncated]`;
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const index = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  const value = bytes / 1024 ** index;
  return `${value >= 10 || index === 0 ? value.toFixed(0) : value.toFixed(1)} ${units[index]}`;
}

export function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('Aborted', 'AbortError'));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new DOMException('Aborted', 'AbortError'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

/**
 * Cheap token estimate used only when a provider does not report usage or when
 * deciding when to trim context. The UI labels these values as estimates.
 */
export function estimateTokens(text: string): number {
  if (!text) return 0;
  let ascii = 0;
  let nonAscii = 0;
  for (const char of text) {
    if (char.codePointAt(0)! > 0x7f) nonAscii += 1;
    else ascii += 1;
  }
  return Math.max(1, Math.ceil(ascii / 4 + nonAscii / 2));
}

export function estimateMessageTokens(text: string): number {
  return estimateTokens(text) + 4;
}

export function calculateCostUsd(
  inputTokens: number,
  outputTokens: number,
  inputPricePerMillion: number,
  outputPricePerMillion: number,
): number {
  const input = Math.max(0, inputTokens) * Math.max(0, inputPricePerMillion) / 1_000_000;
  const output = Math.max(0, outputTokens) * Math.max(0, outputPricePerMillion) / 1_000_000;
  const total = input + output;
  return Number.isFinite(total) ? total : 0;
}

export function maskSecret(last4: string | null): string {
  return last4 ? `••••••••${last4}` : '';
}

export function slugify(value: string): string {
  const slug = value
    .normalize('NFKD')
    .toLowerCase()
    .trim()
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
  return slug || `project-${Date.now().toString(36)}`;
}

export function parseDurationMs(value: unknown, fallback: number): number {
  const numberValue = typeof value === 'string' ? Number(value) : value;
  if (typeof numberValue !== 'number' || !Number.isFinite(numberValue)) return fallback;
  return Math.max(0, Math.trunc(numberValue));
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === 'string') return error;
  return 'Unknown error';
}

export function isAbortError(error: unknown): boolean {
  return (
    (error instanceof DOMException && error.name === 'AbortError') ||
    (error instanceof Error && (error.name === 'AbortError' || error.message === 'The operation was aborted'))
  );
}

export function parseRetryAfter(value: string | null): number | null {
  if (!value) return null;
  const seconds = Number(value);
  if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000);
  const date = Date.parse(value);
  if (Number.isFinite(date)) return Math.max(0, date - Date.now());
  return null;
}

export function firstNonEmpty<T>(...values: (T | null | undefined)[]): T | undefined {
  return values.find((value): value is T => {
    if (value === null || value === undefined) return false;
    if (typeof value === 'string' && value.length === 0) return false;
    return true;
  });
}

export function intlLocale(locale: string): string {
  switch (locale) {
    case 'ja':
      return 'ja-JP';
    case 'zh-CN':
      return 'zh-CN';
    case 'ko':
      return 'ko-KR';
    default:
      return 'en-US';
  }
}
