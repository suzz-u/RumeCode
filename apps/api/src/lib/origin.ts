import type { FastifyRequest } from 'fastify';

function normalizeHost(value: string | undefined): string | null {
  if (!value) return null;
  return value.split(',')[0]?.trim().toLowerCase() ?? null;
}

export function isAllowedOrigin(
  origin: string | undefined,
  request: FastifyRequest,
  configuredOrigin: string,
): boolean {
  if (!origin) return true;
  if (origin === configuredOrigin.replace(/\/+$/, '')) return true;
  let parsed: URL;
  try {
    parsed = new URL(origin);
  } catch {
    return false;
  }
  const host = normalizeHost(request.headers.host);
  if (host && parsed.host.toLowerCase() === host) return true;
  const forwardedHost = normalizeHost(
    typeof request.headers['x-forwarded-host'] === 'string'
      ? request.headers['x-forwarded-host']
      : undefined,
  );
  return Boolean(forwardedHost && parsed.host.toLowerCase() === forwardedHost);
}
