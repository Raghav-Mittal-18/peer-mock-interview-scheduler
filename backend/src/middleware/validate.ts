import type { NextFunction, Request, Response } from 'express';
import type { ZodSchema } from 'zod';

export function validateBody<T>(schema: ZodSchema<T>) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: 'Validation failed',
        code: 'VALIDATION_ERROR',
        details: parsed.error.issues.map((i) => ({ field: i.path.join('.') || 'body', message: i.message })),
      });
      return;
    }
    req.body = parsed.data;
    next();
  };
}

export function validateParams<T>(schema: ZodSchema<T>) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const parsed = schema.safeParse(req.params);
    if (!parsed.success) {
      res.status(400).json({
        error: 'Invalid route parameter',
        code: 'VALIDATION_ERROR',
        details: parsed.error.issues.map((i) => ({ field: i.path.join('.') || 'params', message: i.message })),
      });
      return;
    }
    next();
  };
}

export function validateQuery<T>(schema: ZodSchema<T>) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const parsed = schema.safeParse(req.query);
    if (!parsed.success) {
      res.status(400).json({
        error: 'Invalid query parameter',
        code: 'VALIDATION_ERROR',
        details: parsed.error.issues.map((i) => ({ field: i.path.join('.') || 'query', message: i.message })),
      });
      return;
    }
    next();
  };
}
