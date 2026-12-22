import crypto from 'node:crypto';
import { z } from 'zod';

const KNOWN_WEAK = new Set([
  'secret',
  'changeme',
  'default',
  'jwtsecret',
  'password',
  'dev-secret',
  'your-secret-here',
]);

function isWeak(value: string | undefined): boolean {
  if (!value) return true;
  const trimmed = value.trim();
  if (trimmed.length < 32) return true;
  const lower = trimmed.toLowerCase();
  if (KNOWN_WEAK.has(lower)) return true;
  return lower.includes('change_me') || lower.includes('replace_me') || lower.includes('example');
}

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  CORS_ORIGINS: z.string().trim().default('http://localhost:5173,http://localhost:3000'),
  MONGODB_URI: z.string().trim().optional(),
  JWT_ACCESS_SECRET: z.string().trim().optional(),
  JWT_REFRESH_SECRET: z.string().trim().optional(),
  JWT_ISSUER: z.string().trim().default('peerprep-api'),
  JWT_AUDIENCE: z.string().trim().default('peerprep-web'),
  ACCESS_TOKEN_TTL_MIN: z.coerce.number().int().min(5).max(60).default(15),
  REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().min(1).max(30).default(7),
  SMTP_HOST: z.string().trim().optional(),
  SMTP_PORT: z.coerce.number().int().min(1).max(65535).default(1025),
  SMTP_USER: z.string().trim().optional(),
  SMTP_PASS: z.string().trim().optional(),
  SMTP_FROM: z.string().trim().default('PeerPrep <no-reply@peerprep.local>'),
  ADMIN_EMAIL: z.string().trim().email().optional().or(z.literal('')),
  ADMIN_PASSWORD: z.string().trim().optional(),
  ADMIN_NAME: z.string().trim().min(2).max(80).default('Platform Admin'),
});

export interface BackendConfig {
  nodeEnv: 'development' | 'production' | 'test';
  isProduction: boolean;
  port: number;
  allowedOrigins: string[];
  mongodbUri: string;
  jwtAccessSecret: string;
  jwtRefreshSecret: string;
  jwtIssuer: string;
  jwtAudience: string;
  accessTokenTtlSec: number;
  refreshTokenTtlSec: number;
  smtp: {
    host: string | null;
    port: number;
    user: string | null;
    pass: string | null;
    from: string;
  };
  admin: {
    email: string | null;
    password: string | null;
    name: string;
  };
}

export function loadBackendConfig(source: NodeJS.ProcessEnv = process.env): BackendConfig {
  const parsed = envSchema.safeParse(source);
  if (!parsed.success) {
    const fields = parsed.error.issues.map((i) => i.path.join('.') || 'env').join(', ');
    throw new Error(`Invalid environment configuration for fields: ${fields}`);
  }

  const env = parsed.data;
  const isProduction = env.NODE_ENV === 'production';

  if (isProduction) {
    const errors: string[] = [];
    if (isWeak(env.JWT_ACCESS_SECRET)) errors.push('JWT_ACCESS_SECRET must be >= 32 random chars');
    if (isWeak(env.JWT_REFRESH_SECRET)) errors.push('JWT_REFRESH_SECRET must be >= 32 random chars');
    if (env.JWT_ACCESS_SECRET && env.JWT_ACCESS_SECRET === env.JWT_REFRESH_SECRET) {
      errors.push('JWT_ACCESS_SECRET and JWT_REFRESH_SECRET must be distinct');
    }
    if (!env.MONGODB_URI || (!env.MONGODB_URI.startsWith('mongodb://') && !env.MONGODB_URI.startsWith('mongodb+srv://'))) {
      errors.push('MONGODB_URI must be a valid MongoDB connection string');
    }
    if (!env.SMTP_HOST) errors.push('SMTP_HOST must be configured in production');
    if (errors.length > 0) {
      throw new Error(`Production startup aborted:\n- ${errors.join('\n- ')}`);
    }
  }

  return {
    nodeEnv: env.NODE_ENV,
    isProduction,
    port: env.PORT,
    allowedOrigins: env.CORS_ORIGINS.split(',').map((o) => o.trim().replace(/\/+$/, '')).filter((o) => o.startsWith('http')),
    mongodbUri: env.MONGODB_URI || 'mongodb://127.0.0.1:27017/peerprep',
    jwtAccessSecret: !isWeak(env.JWT_ACCESS_SECRET) && env.JWT_ACCESS_SECRET
      ? env.JWT_ACCESS_SECRET
      : crypto.randomBytes(48).toString('hex'),
    jwtRefreshSecret: !isWeak(env.JWT_REFRESH_SECRET) && env.JWT_REFRESH_SECRET
      ? env.JWT_REFRESH_SECRET
      : crypto.randomBytes(48).toString('hex'),
    jwtIssuer: env.JWT_ISSUER,
    jwtAudience: env.JWT_AUDIENCE,
    accessTokenTtlSec: env.ACCESS_TOKEN_TTL_MIN * 60,
    refreshTokenTtlSec: env.REFRESH_TOKEN_TTL_DAYS * 86400,
    smtp: {
      host: env.SMTP_HOST || null,
      port: env.SMTP_PORT,
      user: env.SMTP_USER || null,
      pass: env.SMTP_PASS || null,
      from: env.SMTP_FROM,
    },
    admin: {
      email: env.ADMIN_EMAIL ? env.ADMIN_EMAIL.toLowerCase() : null,
      password: env.ADMIN_PASSWORD || null,
      name: env.ADMIN_NAME,
    },
  };
}
