export class ApiError extends Error {
  readonly statusCode: number;
  readonly code: string;
  readonly details: string | null;
  readonly extra: Record<string, unknown> | undefined;

  constructor(
    statusCode: number,
    code: string,
    message: string,
    options?: { details?: string | null; extra?: Record<string, unknown> },
  ) {
    super(message);
    this.name = 'ApiError';
    this.statusCode = statusCode;
    this.code = code;
    this.details = options?.details ?? null;
    this.extra = options?.extra;
  }
}

export function badRequest(code: string, message: string, details?: string): ApiError {
  return new ApiError(400, code, message, { details });
}

export function unauthorized(message = 'Sign in to continue.'): ApiError {
  return new ApiError(401, 'UNAUTHORIZED', message);
}

export function forbidden(message = 'You do not have permission to do that.'): ApiError {
  return new ApiError(403, 'FORBIDDEN', message);
}

export function notFound(code: string, message: string): ApiError {
  return new ApiError(404, code, message);
}

export function conflict(code: string, message: string): ApiError {
  return new ApiError(409, code, message);
}
