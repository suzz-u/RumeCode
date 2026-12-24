import type { FastifyRequest } from 'fastify';
import type { ZodType } from 'zod';
import { badRequest } from './errors';

export function parseBody<T>(request: FastifyRequest, schema: ZodType<T>): T {
  const result = schema.safeParse(request.body ?? {});
  if (!result.success) {
    const details = result.error.issues
      .map((issue) => `${issue.path.join('.') || 'body'}: ${issue.message}`)
      .join('; ')
      .slice(0, 2000);
    throw badRequest('VALIDATION_ERROR', 'Check the request fields.', details);
  }
  return result.data;
}

export function parseParams<T>(request: FastifyRequest, schema: ZodType<T>): T {
  const result = schema.safeParse(request.params ?? {});
  if (!result.success) {
    const details = result.error.issues
      .map((issue) => `${issue.path.join('.') || 'params'}: ${issue.message}`)
      .join('; ')
      .slice(0, 2000);
    throw badRequest('VALIDATION_ERROR', 'Invalid route parameters.', details);
  }
  return result.data;
}

export function queryRecord(request: FastifyRequest): Record<string, unknown> {
  return typeof request.query === 'object' && request.query !== null && !Array.isArray(request.query)
    ? (request.query as Record<string, unknown>)
    : {};
}

export function queryString(request: FastifyRequest, key: string): string | undefined {
  const value = queryRecord(request)[key];
  if (typeof value === 'string') return value;
  if (Array.isArray(value) && typeof value[0] === 'string') return value[0];
  return undefined;
}

export function queryBoolean(request: FastifyRequest, key: string): boolean {
  const value = queryString(request, key);
  return value === '1' || value === 'true' || value === 'yes';
}

export function queryNumber(request: FastifyRequest, key: string): number | undefined {
  const value = queryString(request, key);
  if (value === undefined || value === '') return undefined;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

export function bodyRecord(request: FastifyRequest): Record<string, unknown> {
  const body = request.body;
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    throw badRequest('VALIDATION_ERROR', 'A JSON object body is required.');
  }
  return body as Record<string, unknown>;
}

export function routeString(request: FastifyRequest, key: string): string {
  const params = request.params as Record<string, unknown> | undefined;
  const value = params?.[key];
  if (typeof value !== 'string' || !value) {
    throw badRequest('VALIDATION_ERROR', `${key} is required.`);
  }
  return value;
}
