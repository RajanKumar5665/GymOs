import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { z, type ZodType } from 'zod';
import { AppError } from './errors';

interface Schemas {
  body?: ZodType;
  query?: ZodType;
  params?: ZodType;
}

/**
 * Validates body/query/params with shared Zod schemas.
 * Parsed values: req.body (replaced), req.valid.query, req.valid.params.
 */
export function validate(schemas: Schemas): RequestHandler {
  return (req: Request, _res: Response, next: NextFunction) => {
    const valid: { query?: unknown; params?: unknown } = {};
    for (const part of ['params', 'query', 'body'] as const) {
      const schema = schemas[part];
      if (!schema) continue;
      const result = schema.safeParse(req[part] ?? {});
      if (!result.success) {
        throw new AppError('VALIDATION_FAILED', 'Some fields are invalid', z.flattenError(result.error));
      }
      if (part === 'body') req.body = result.data;
      else valid[part] = result.data;
    }
    req.valid = { ...req.valid, ...valid };
    next();
  };
}

/** Typed accessors used by controllers. */
export const q = <T>(req: Request) => req.valid?.query as T;
export const p = <T>(req: Request) => req.valid?.params as T;

export function created<T>(res: Response, data: T) {
  res.status(201).json({ data });
}

export function ok<T>(res: Response, data: T, meta?: unknown) {
  res.json(meta === undefined ? { data } : { data, meta });
}
