import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import type { NextFunction, Request, Response } from 'express';
import type { AppConfig } from './env.ts';
import type { Role } from '../shared/types.ts';
import { hasUnsafeMongoKey } from '../shared/validation.ts';

export const BCRYPT_COST = 12;
export const ACCESS_COOKIE_NAME = 'pp_access';
export const REFRESH_COOKIE_NAME = 'pp_refresh';
export const CSRF_HEADER_NAME = 'x-requested-with';

export interface AccessTokenPayload {
  sub: string;
  role: Role;
  tv: number;
  typ: 'access';
}

export interface RefreshTokenPayload {
  sub: string;
  jti: string;
  fam: string;
  tv: number;
  typ: 'refresh';
}

// Lazily pre-computed dummy hash so missing-user login checks take comparable CPU time without blocking startup.
let dummyHashPromise: Promise<string> | null = null;
function getDummyPasswordHash(): Promise<string> {
  if (!dummyHashPromise) {
    dummyHashPromise = bcrypt.hash(crypto.randomBytes(24).toString('hex'), BCRYPT_COST);
  }
  return dummyHashPromise;
}

export async function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, BCRYPT_COST);
}

export async function verifyPassword(password: string, hash: string | null): Promise<boolean> {
  const target = hash ?? (await getDummyPasswordHash());
  return bcrypt.compare(password, target);
}

export function sha256(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

export function generateObjectId(): string {
  return crypto.randomBytes(12).toString('hex');
}

export function signAccessToken(config: AppConfig, user: { id: string; role: Role; tokenVersion: number }): string {
  const payload: AccessTokenPayload = {
    sub: user.id,
    role: user.role,
    tv: user.tokenVersion,
    typ: 'access',
  };
  return jwt.sign(payload, config.jwtAccessSecret, {
    algorithm: 'HS256',
    expiresIn: config.accessTokenTtlSec,
    issuer: config.jwtIssuer,
    audience: config.jwtAudience,
  });
}

export function signRefreshToken(
  config: AppConfig,
  user: { id: string; tokenVersion: number },
  family?: string,
): { token: string; jti: string; family: string; expiresAt: Date } {
  const jti = crypto.randomBytes(16).toString('hex');
  const fam = family ?? crypto.randomBytes(12).toString('hex');
  const payload: RefreshTokenPayload = {
    sub: user.id,
    jti,
    fam,
    tv: user.tokenVersion,
    typ: 'refresh',
  };
  const token = jwt.sign(payload, config.jwtRefreshSecret, {
    algorithm: 'HS256',
    expiresIn: config.refreshTokenTtlSec,
    issuer: config.jwtIssuer,
    audience: config.jwtAudience,
  });
  const expiresAt = new Date(Date.now() + config.refreshTokenTtlSec * 1000);
  return { token, jti, family: fam, expiresAt };
}

export function verifyAccessToken(config: AppConfig, token: string): AccessTokenPayload {
  const decoded = jwt.verify(token, config.jwtAccessSecret, {
    algorithms: ['HS256'],
    issuer: config.jwtIssuer,
    audience: config.jwtAudience,
  }) as jwt.JwtPayload;

  if (
    decoded.typ !== 'access' ||
    typeof decoded.sub !== 'string' ||
    typeof decoded.role !== 'string' ||
    typeof decoded.tv !== 'number'
  ) {
    throw new Error('Invalid access token claims');
  }

  return {
    sub: decoded.sub,
    role: decoded.role as Role,
    tv: decoded.tv,
    typ: 'access',
  };
}

export function verifyRefreshToken(config: AppConfig, token: string): RefreshTokenPayload {
  const decoded = jwt.verify(token, config.jwtRefreshSecret, {
    algorithms: ['HS256'],
    issuer: config.jwtIssuer,
    audience: config.jwtAudience,
  }) as jwt.JwtPayload;

  if (
    decoded.typ !== 'refresh' ||
    typeof decoded.sub !== 'string' ||
    typeof decoded.jti !== 'string' ||
    typeof decoded.fam !== 'string' ||
    typeof decoded.tv !== 'number'
  ) {
    throw new Error('Invalid refresh token claims');
  }

  return {
    sub: decoded.sub,
    jti: decoded.jti,
    fam: decoded.fam,
    tv: decoded.tv,
    typ: 'refresh',
  };
}

function isHttpsRequest(req: Request): boolean {
  const forwardedProto = req.headers['x-forwarded-proto'];
  if (typeof forwardedProto === 'string') {
    return forwardedProto.split(',')[0].trim().toLowerCase() === 'https';
  }
  return req.secure;
}

export function buildCookieAttributes(req: Request, maxAgeMs: number): string[] {
  const secure = isHttpsRequest(req);
  const attrs = ['Path=/', 'HttpOnly', `Max-Age=${Math.floor(maxAgeMs / 1000)}`];
  if (secure) {
    attrs.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    attrs.push('SameSite=Lax');
  }
  return attrs;
}

export function setAuthCookies(
  req: Request,
  res: Response,
  config: AppConfig,
  accessToken: string,
  refreshToken: string,
): void {
  const accessAttrs = buildCookieAttributes(req, config.accessTokenTtlSec * 1000);
  const refreshAttrs = buildCookieAttributes(req, config.refreshTokenTtlSec * 1000);
  res.append('Set-Cookie', `${ACCESS_COOKIE_NAME}=${encodeURIComponent(accessToken)}; ${accessAttrs.join('; ')}`);
  res.append('Set-Cookie', `${REFRESH_COOKIE_NAME}=${encodeURIComponent(refreshToken)}; ${refreshAttrs.join('; ')}`);
}

export function clearAuthCookies(req: Request, res: Response): void {
  const clearAttrs = buildCookieAttributes(req, 0);
  res.append('Set-Cookie', `${ACCESS_COOKIE_NAME}=; ${clearAttrs.join('; ')}`);
  res.append('Set-Cookie', `${REFRESH_COOKIE_NAME}=; ${clearAttrs.join('; ')}`);
}

export function extractOriginHeaderHost(origin: string): string | null {
  try {
    return new URL(origin).host.toLowerCase();
  } catch {
    return null;
  }
}

export function isOriginAllowed(req: Request, config: AppConfig, origin: string | undefined): boolean {
  if (!origin) return true;
  const normalized = origin.trim().replace(/\/+$/, '');
  if (config.allowedOrigins.includes(normalized)) return true;

  const originHost = extractOriginHeaderHost(normalized);
  if (!originHost) return false;

  const forwardedHost = typeof req.headers['x-forwarded-host'] === 'string'
    ? req.headers['x-forwarded-host'].split(',')[0].trim().toLowerCase()
    : null;
  const directHost = (req.headers.host ?? '').toLowerCase();

  return originHost === forwardedHost || originHost === directHost;
}

export function csrfProtection(config: AppConfig) {
  const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
  return (req: Request, res: Response, next: NextFunction): void => {
    if (SAFE_METHODS.has(req.method)) {
      next();
      return;
    }

    const origin = typeof req.headers.origin === 'string' ? req.headers.origin : undefined;
    const customHeader = req.headers[CSRF_HEADER_NAME];

    if (origin && !isOriginAllowed(req, config, origin)) {
      res.status(403).json({ error: 'Cross-origin request rejected', code: 'CSRF_ORIGIN_MISMATCH' });
      return;
    }

    // Require either an allowed Origin header or the custom anti-CSRF header when cookies are sent
    const hasAuthCookie = Boolean(req.cookies?.[ACCESS_COOKIE_NAME] || req.cookies?.[REFRESH_COOKIE_NAME]);
    if (hasAuthCookie && !origin && customHeader !== 'PeerPrep') {
      res.status(403).json({ error: 'Missing CSRF protection header', code: 'CSRF_HEADER_REQUIRED' });
      return;
    }

    next();
  };
}

export function rejectNoSqlInjection(req: Request, res: Response, next: NextFunction): void {
  if (
    hasUnsafeMongoKey(req.body) ||
    hasUnsafeMongoKey(req.query) ||
    hasUnsafeMongoKey(req.params)
  ) {
    res.status(400).json({ error: 'Request contains disallowed operator keys', code: 'INVALID_INPUT_KEYS' });
    return;
  }
  next();
}
