import { ERROR_CODES, type ErrorCode } from '@gymos/shared';

/** The one error type services throw. HTTP status comes from the shared error-code table. */
export class AppError extends Error {
  readonly status: number;
  constructor(
    readonly code: ErrorCode,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
    this.name = 'AppError';
    this.status = ERROR_CODES[code];
  }
}

export const notFound = (what = 'Record') => new AppError('NOT_FOUND', `${what} not found`);
export const forbidden = (message = 'You do not have access to this resource') => new AppError('FORBIDDEN', message);
