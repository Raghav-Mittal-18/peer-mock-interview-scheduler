import { rateLimit } from 'express-rate-limit';

function buildLimiter(windowMs: number, max: number, message: string) {
  return rateLimit({
    windowMs,
    max,
    standardHeaders: true,
    legacyHeaders: false,
    handler: (_req, res) => {
      res.setHeader('Retry-After', String(Math.ceil(windowMs / 1000)));
      res.status(429).json({ error: message, code: 'RATE_LIMITED' });
    },
  });
}

export const globalRateLimiter = buildLimiter(15 * 60_000, 400, 'Too many requests. Please slow down.');
export const authRateLimiter = buildLimiter(15 * 60_000, 25, 'Too many authentication attempts.');
export const bookingRateLimiter = buildLimiter(10 * 60_000, 30, 'Booking rate limit reached.');
export const feedbackRateLimiter = buildLimiter(10 * 60_000, 20, 'Feedback rate limit reached.');
