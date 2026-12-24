export class RunnerError extends Error {
  readonly statusCode: number;
  readonly code: string;

  constructor(statusCode: number, code: string, message: string) {
    super(message);
    this.name = 'RunnerError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

export function isNodeError(error: unknown, code?: string): error is NodeJS.ErrnoException {
  if (!(error instanceof Error) || !('code' in error)) return false;
  return code ? (error as NodeJS.ErrnoException).code === code : true;
}

export function runnerErrorFromUnknown(error: unknown): RunnerError {
  if (error instanceof RunnerError) return error;
  if (error instanceof Error) return new RunnerError(500, 'RUNNER_ERROR', error.message);
  return new RunnerError(500, 'RUNNER_ERROR', 'Unexpected runner error');
}
