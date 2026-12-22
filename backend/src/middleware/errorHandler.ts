import type { NextFunction, Request, Response } from 'express';
import type { Logger } from 'pino';
import { ZodError } from 'zod';

export class HttpError extends Error {
  constructor(
    public readonly statusCode: number,
    message: string,
    public readonly code?: string,
  ) {
    super(message);
  }
}

export function createErrorHandler(logger: Logger) {
  return (err: unknown, _req: Request, res: Response, _next: NextFunction): void => {
    if (err instanceof ZodError) {
      res.status(400).json({
        error: 'Validation failed',
        code: 'VALIDATION_ERROR',
        details: err.issues.map((i) => ({ field: i.path.join('.') || 'body', message: i.message })),
      });
      return;
    }
    if (err instanceof HttpError) {
      res.status(err.statusCode).json({ error: err.message, code: err.code });
      return;
    }
    if (typeof err === 'object' && err !== null && 'code' in err && (err as { code?: number }).code === 11000) {
      res.status(409).json({ error: 'Resource conflict: duplicate record', code: 'DUPLICATE_KEY' });
      return;
    }
    if (typeof err === 'object' && err !== null && 'type' in err && (err as { type?: string }).type === 'entity.too.large') {
      res.status(413).json({ error: 'Request payload is too large', code: 'PAYLOAD_TOO_LARGE' });
      return;
    }
    if (err instanceof SyntaxError && 'status' in err && (err as { status?: number }).status === 400) {
      res.status(400).json({ error: 'Malformed JSON body', code: 'INVALID_JSON' });
      return;
    }
    logger.error({ err: err instanceof Error ? err.message : 'Unknown error' }, 'Unhandled backend error');
    res.status(500).json({ error: 'An unexpected server error occurred', code: 'INTERNAL_ERROR' });
  };
}
