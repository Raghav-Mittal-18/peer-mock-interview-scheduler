import type { NextFunction, Request, Response } from 'express';
import { hasUnsafeMongoKey } from '../../../shared/validation.ts';
import type { BackendConfig } from '../config/env.ts';

export const ACCESS_COOKIE = 'pp_access';
export const REFRESH_COOKIE = 'pp_refresh';

export function sanitizeNoSql(req: Request, res: Response, next: NextFunction): void {
  if (hasUnsafeMongoKey(req.body) || hasUnsafeMongoKey(req.query) || hasUnsafeMongoKey(req.params)) {
    res.status(400).json({ error: 'Request contains disallowed operator keys', code: 'INVALID_INPUT_KEYS' });
    return;
  }
  next();
}

export function isOriginAllowedForRequest(req: Request, config: BackendConfig, origin: string | undefined): boolean {
  if (!origin) return true;
  const normalized = origin.trim().replace(/\/+$/, '');
  if (config.allowedOrigins.includes(normalized)) return true;

  try {
    const originHost = new URL(normalized).host.toLowerCase();
    const forwardedHost = typeof req.headers['x-forwarded-host'] === 'string'
      ? req.headers['x-forwarded-host'].split(',')[0].trim().toLowerCase()
      : '';
    const directHost = (req.headers.host ?? '').toLowerCase();
    return Boolean(originHost && (originHost === forwardedHost || originHost === directHost));
  } catch {
    return false;
  }
}

export function csrfGuard(config: BackendConfig) {
  const SAFE = new Set(['GET', 'HEAD', 'OPTIONS']);
  return (req: Request, res: Response, next: NextFunction): void => {
    if (SAFE.has(req.method)) {
      next();
      return;
    }
    const origin = typeof req.headers.origin === 'string' ? req.headers.origin : undefined;
    if (origin && !isOriginAllowedForRequest(req, config, origin)) {
      res.status(403).json({ error: 'Cross-origin request rejected', code: 'CSRF_ORIGIN_MISMATCH' });
      return;
    }
    const hasCookie = Boolean(req.cookies?.[ACCESS_COOKIE] || req.cookies?.[REFRESH_COOKIE]);
    if (hasCookie && !origin && req.headers['x-requested-with'] !== 'PeerPrep') {
      res.status(403).json({ error: 'Missing CSRF protection header', code: 'CSRF_HEADER_REQUIRED' });
      return;
    }
    next();
  };
}
