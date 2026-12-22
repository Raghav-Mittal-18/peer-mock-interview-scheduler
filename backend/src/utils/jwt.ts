import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';
import type { BackendConfig } from '../config/env.ts';
import type { Role } from '../../../shared/types.ts';

export const BCRYPT_COST = 12;
const DUMMY_HASH = bcrypt.hashSync(crypto.randomBytes(24).toString('hex'), BCRYPT_COST);

export async function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, BCRYPT_COST);
}

export async function verifyPassword(password: string, hash: string | null): Promise<boolean> {
  return bcrypt.compare(password, hash || DUMMY_HASH);
}

export function sha256(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

export function signAccessToken(
  config: BackendConfig,
  user: { id: string; role: Role; tokenVersion: number },
): string {
  return jwt.sign(
    { sub: user.id, role: user.role, tv: user.tokenVersion, typ: 'access' },
    config.jwtAccessSecret,
    {
      algorithm: 'HS256',
      expiresIn: config.accessTokenTtlSec,
      issuer: config.jwtIssuer,
      audience: config.jwtAudience,
    },
  );
}

export function signRefreshToken(
  config: BackendConfig,
  user: { id: string; tokenVersion: number },
  family?: string,
) {
  const jti = crypto.randomBytes(16).toString('hex');
  const fam = family ?? crypto.randomBytes(12).toString('hex');
  const token = jwt.sign(
    { sub: user.id, jti, fam, tv: user.tokenVersion, typ: 'refresh' },
    config.jwtRefreshSecret,
    {
      algorithm: 'HS256',
      expiresIn: config.refreshTokenTtlSec,
      issuer: config.jwtIssuer,
      audience: config.jwtAudience,
    },
  );
  return { token, jti, family: fam, expiresAt: new Date(Date.now() + config.refreshTokenTtlSec * 1000) };
}

export function verifyAccessToken(config: BackendConfig, token: string) {
  const decoded = jwt.verify(token, config.jwtAccessSecret, {
    algorithms: ['HS256'],
    issuer: config.jwtIssuer,
    audience: config.jwtAudience,
  }) as jwt.JwtPayload;
  if (decoded.typ !== 'access' || typeof decoded.sub !== 'string' || typeof decoded.role !== 'string' || typeof decoded.tv !== 'number') {
    throw new Error('Invalid access token claims');
  }
  return { sub: decoded.sub, role: decoded.role as Role, tv: decoded.tv };
}

export function verifyRefreshToken(config: BackendConfig, token: string) {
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
  return { sub: decoded.sub, jti: decoded.jti, fam: decoded.fam, tv: decoded.tv };
}
