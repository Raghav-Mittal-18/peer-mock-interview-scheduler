import pino from 'pino';

export function createBackendLogger(nodeEnv: 'development' | 'production' | 'test') {
  return pino({
    level: nodeEnv === 'test' ? 'silent' : nodeEnv === 'production' ? 'warn' : 'info',
    redact: {
      paths: [
        'password',
        'passwordHash',
        'accessToken',
        'refreshToken',
        'refreshTokenHashes',
        'token',
        'req.headers.authorization',
        'req.headers.cookie',
        'req.body.password',
        'smtp.pass',
      ],
      censor: '[REDACTED]',
    },
    base: { service: 'peerprep-backend' },
  });
}
