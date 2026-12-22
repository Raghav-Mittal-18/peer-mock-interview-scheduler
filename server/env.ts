import crypto from 'node:crypto';
import { z } from 'zod';

const KNOWN_WEAK_SECRETS = new Set([
  'secret',
  'changeme',
  'default',
  'jwtsecret',
  'your-secret-here',
  'replace-with-strong-random-secret',
  'dev-secret',
  'password',
]);

function isWeakSecret(val: string | undefined): boolean {
  if (!val) return true;
  const trimmed = val.trim();
  if (trimmed.length < 32) return true;
  const lower = trimmed.toLowerCase();
  if (KNOWN_WEAK_SECRETS.has(lower)) return true;
  if (lower.includes('change_me') || lower.includes('replace_me') || lower.includes('example')) {
    return true;
  }
  return false;
}

const rawEnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  APP_URL: z.string().trim().optional(),
  CORS_ORIGINS: z.string().trim().optional(),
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
  DISABLE_RATE_LIMIT_FOR_TESTS: z.enum(['true', 'false']).optional(),
});

export interface AppConfig {
  nodeEnv: 'development' | 'production' | 'test';
  isProduction: boolean;
  isTest: boolean;
  port: number;
  allowedOrigins: string[];
  mongodbUri: string | null;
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

export function loadConfig(source: NodeJS.ProcessEnv = process.env): AppConfig {
  const parsed = rawEnvSchema.safeParse(source);
  if (!parsed.success) {
    const fields = parsed.error.issues.map((i) => i.path.join('.') || 'env').join(', ');
    throw new Error(`Invalid environment configuration for fields: ${fields}`);
  }

  const env = parsed.data;
  const isProduction = env.NODE_ENV === 'production';
  const isTest = env.NODE_ENV === 'test';

  if (isProduction) {
    const errors: string[] = [];
    if (isWeakSecret(env.JWT_ACCESS_SECRET)) {
      errors.push('JWT_ACCESS_SECRET must be set to a random string of at least 32 characters');
    }
    if (isWeakSecret(env.JWT_REFRESH_SECRET)) {
      errors.push('JWT_REFRESH_SECRET must be set to a random string of at least 32 characters');
    }
    if (env.JWT_ACCESS_SECRET && env.JWT_ACCESS_SECRET === env.JWT_REFRESH_SECRET) {
      errors.push('JWT_ACCESS_SECRET and JWT_REFRESH_SECRET must be distinct values');
    }
    if (!env.MONGODB_URI || (!env.MONGODB_URI.startsWith('mongodb://') && !env.MONGODB_URI.startsWith('mongodb+srv://'))) {
      errors.push('MONGODB_URI must be set to a valid MongoDB connection URI');
    }
    if (!env.SMTP_HOST) {
      errors.push('SMTP_HOST must be configured in production');
    }
    if (errors.length > 0) {
      throw new Error(`Production startup aborted due to insecure configuration:\n- ${errors.join('\n- ')}`);
    }
  }

  const jwtAccessSecret =
    !isWeakSecret(env.JWT_ACCESS_SECRET) && env.JWT_ACCESS_SECRET
      ? env.JWT_ACCESS_SECRET
      : crypto.randomBytes(48).toString('hex');

  const jwtRefreshSecret =
    !isWeakSecret(env.JWT_REFRESH_SECRET) && env.JWT_REFRESH_SECRET
      ? env.JWT_REFRESH_SECRET
      : crypto.randomBytes(48).toString('hex');

  const configuredOrigins = (env.CORS_ORIGINS ?? '')
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean);

  if (env.APP_URL) {
    const candidate = env.APP_URL.trim().replace(/\/+$/, '');
    if (candidate.startsWith('http://') || candidate.startsWith('https://')) {
      configuredOrigins.push(candidate);
    }
  }

  if (!isProduction) {
    configuredOrigins.push(
      `http://localhost:${env.PORT}`,
      `http://127.0.0.1:${env.PORT}`,
      'http://localhost:5173',
      'http://127.0.0.1:5173',
    );
  }

  return {
    nodeEnv: env.NODE_ENV,
    isProduction,
    isTest,
    port: env.PORT,
    allowedOrigins: Array.from(new Set(configuredOrigins)),
    mongodbUri: env.MONGODB_URI || null,
    jwtAccessSecret,
    jwtRefreshSecret,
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
