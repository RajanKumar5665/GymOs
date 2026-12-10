import type { NextFunction, Request, Response } from 'express';
import type { ApiErrorBody } from '@gymos/shared';
import { AppError } from '../lib/errors';
import { logger } from '../lib/logger';

export function notFoundHandler(_req: Request, res: Response) {
  const body: ApiErrorBody = { error: { code: 'NOT_FOUND', message: 'Route not found' } };
  res.status(404).json(body);
}

export function errorHandler(err: unknown, req: Request, res: Response, _next: NextFunction) {
  const requestId = String(req.id);
  if (err instanceof AppError) {
    if (err.status >= 500) logger.error({ err, requestId }, err.message);
    const body: ApiErrorBody = { error: { code: err.code, message: err.message, details: err.details, requestId } };
    return res.status(err.status).json(body);
  }

  // Malformed JSON body
  if ((err as { type?: string })?.type === 'entity.parse.failed') {
    return res.status(400).json({ error: { code: 'VALIDATION_FAILED', message: 'Malformed JSON body', requestId } });
  }
  if ((err as { type?: string })?.type === 'entity.too.large') {
    return res.status(400).json({ error: { code: 'VALIDATION_FAILED', message: 'Request body too large', requestId } });
  }

  // Postgres constraint violations that slipped past service checks → 409, never leak SQL.
  const pgCode = (err as { code?: string })?.code;
  if (pgCode === '23505') {
    return res.status(409).json({ error: { code: 'CONFLICT', message: 'This record already exists', requestId } });
  }
  if (pgCode === '23503' || pgCode === '23514') {
    const constraint = (err as { constraint?: string }).constraint;
    logger.warn({ code: pgCode, constraint, requestId }, 'constraint violation');
    return res.status(422).json({
      error: {
        code: 'VALIDATION_FAILED',
        message: constraint === 'members_source_active' ? 'Choose an active member source' : 'The data is not valid',
        requestId,
      },
    });
  }

  logger.error({ err, requestId, path: req.path }, 'unhandled error');
  return res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Something went wrong', requestId } });
}
