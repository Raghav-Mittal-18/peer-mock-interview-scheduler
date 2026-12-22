import pino from 'pino';

export function createLogger(nodeEnv: 'development' | 'production' | 'test') {
  return pino({
    level: nodeEnv === 'test' ? 'silent' : nodeEnv === 'production' ? 'warn' : 'info',
    redact: {
      paths: [
        'password',
        'passwordHash',
        'accessToken',
        'refreshToken',
        'token',
        'secret',
        'req.headers.authorization',
        'req.headers.cookie',
        'res.headers["set-cookie"]',
        'req.body.password',
        'req.body.token',
        'req.body.refreshToken',
        'smtp.pass',
      ],
      censor: '[REDACTED]',
    },
    base: { service: 'peerprep-api' },
  });
}

export type Logger = ReturnType<typeof createLogger>;
