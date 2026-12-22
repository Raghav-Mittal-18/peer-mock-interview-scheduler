import express from 'express';
import type { NextFunction, Request, Response } from 'express';
import cookieParser from 'cookie-parser';
import cors from 'cors';
import helmet from 'helmet';
import { rateLimit } from 'express-rate-limit';
import { ZodError } from 'zod';
import type { AppConfig } from './env.ts';
import type { Logger } from './logger.ts';
import { PeerPrepStore, StoreError, toUserDTO } from './store.ts';
import type { StoredUser } from './store.ts';
import { EmailService } from './email.ts';
import type { EmitNotificationFn } from './reminders.ts';
import {
  ACCESS_COOKIE_NAME,
  REFRESH_COOKIE_NAME,
  clearAuthCookies,
  csrfProtection,
  isOriginAllowed,
  rejectNoSqlInjection,
  setAuthCookies,
  signAccessToken,
  signRefreshToken,
  verifyAccessToken,
  verifyPassword,
  verifyRefreshToken,
} from './security.ts';
import {
  adminUpdateUserSchema,
  adminUsersQuerySchema,
  cancelBookingSchema,
  createBookingSchema,
  createFeedbackSchema,
  createSlotSchema,
  idParamSchema,
  listBookingsQuerySchema,
  listSlotsQuerySchema,
  loginSchema,
  registerSchema,
  setupAdminSchema,
  updateSlotSchema,
} from '../shared/validation.ts';
import { checkBookingTransition } from '../shared/stateMachine.ts';
import type { BookingAction } from '../shared/stateMachine.ts';
import type { Role } from '../shared/types.ts';

declare global {
  namespace Express {
    interface Request {
      user?: StoredUser;
    }
  }
}

export interface CreateAppOptions {
  config: AppConfig;
  store: PeerPrepStore;
  emailService: EmailService;
  logger: Logger;
  emitNotification?: EmitNotificationFn;
  rateLimitMax?: {
    global?: number;
    auth?: number;
    booking?: number;
    feedback?: number;
  };
}

function makeLimiter(windowMs: number, max: number, message: string) {
  return rateLimit({
    windowMs,
    max,
    standardHeaders: true,
    legacyHeaders: false,
    handler: (_req, res) => {
      const retryAfterSec = Math.ceil(windowMs / 1000);
      res.setHeader('Retry-After', String(retryAfterSec));
      res.status(429).json({ error: message, code: 'RATE_LIMITED' });
    },
  });
}

function formatZodIssues(error: ZodError) {
  return error.issues.map((issue) => ({
    field: issue.path.join('.') || 'body',
    message: issue.message,
  }));
}

export function createApiApp(options: CreateAppOptions) {
  const { config, store, emailService, logger } = options;
  const emitNotification = options.emitNotification ?? (() => undefined);

  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  // Security headers (CSP allows narrow 'unsafe-inline' style-src for Tailwind/Framer Motion; script-src stays 'self')
  app.use(
    helmet({
      contentSecurityPolicy: {
        useDefaults: false,
        directives: {
          defaultSrc: ["'self'"],
          // Vite's React plugin injects an inline /@react-refresh preamble only in dev mode.
          scriptSrc: config.nodeEnv === 'development' ? ["'self'", "'unsafe-inline'"] : ["'self'"],
          styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
          fontSrc: ["'self'", 'https://fonts.gstatic.com', 'data:'],
          imgSrc: ["'self'", 'data:', 'blob:'],
          connectSrc: ["'self'", 'ws:', 'wss:', ...config.allowedOrigins],
          objectSrc: ["'none'"],
          baseUri: ["'self'"],
          formAction: ["'self'"],
          frameAncestors: config.isProduction ? ["'none'"] : ["'self'", 'https://*.google.com', 'https://*.run.app'],
        },
      },
      frameguard: config.isProduction ? { action: 'deny' } : false,
      hsts: config.isProduction ? { maxAge: 31536000, includeSubDomains: true, preload: true } : false,
      referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
      crossOriginEmbedderPolicy: false,
      crossOriginResourcePolicy: { policy: 'same-origin' },
    }),
  );

  // Permissions-Policy & no-store headers on API responses
  app.use((req, res, next) => {
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=()');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    if (req.path.startsWith('/api')) {
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
      res.setHeader('Pragma', 'no-cache');
    }
    next();
  });

  // Exact-origin CORS (never wildcard with credentials)
  app.use(
    cors({
      origin: (origin, callback) => {
        if (!origin) {
          callback(null, true);
          return;
        }
        const normalized = origin.trim().replace(/\/+$/, '');
        if (config.allowedOrigins.includes(normalized)) {
          callback(null, true);
          return;
        }
        if (!config.isProduction) {
          callback(null, false);
          return;
        }
        callback(null, false);
      },
      credentials: true,
      methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
      allowedHeaders: ['Content-Type', 'Authorization', 'X-Requested-With'],
    }),
  );

  app.use(express.json({ limit: '64kb' }));
  app.use(express.urlencoded({ extended: false, limit: '32kb' }));
  app.use(cookieParser());

  // Sanitize all API requests against NoSQL operator keys ($ / .)
  app.use('/api', rejectNoSqlInjection);
  // Protect cookie-authenticated state-changing endpoints against CSRF
  app.use('/api', csrfProtection(config));

  const apiLimiter = makeLimiter(
    15 * 60 * 1000,
    options.rateLimitMax?.global ?? 400,
    'Too many requests. Please slow down and try again shortly.',
  );
  const authLimiter = makeLimiter(
    15 * 60 * 1000,
    options.rateLimitMax?.auth ?? 30,
    'Too many authentication attempts. Please wait before trying again.',
  );
  const bookingLimiter = makeLimiter(
    10 * 60 * 1000,
    options.rateLimitMax?.booking ?? 30,
    'Booking rate limit reached. Please try again later.',
  );
  const feedbackLimiter = makeLimiter(
    10 * 60 * 1000,
    options.rateLimitMax?.feedback ?? 20,
    'Feedback submission limit reached. Please try again later.',
  );

  app.use('/api', apiLimiter);

  const issueSession = (req: Request, res: Response, user: StoredUser, family?: string) => {
    const accessToken = signAccessToken(config, {
      id: user.id,
      role: user.role,
      tokenVersion: user.tokenVersion,
    });
    const refresh = signRefreshToken(config, { id: user.id, tokenVersion: user.tokenVersion }, family);
    store.storeRefreshToken(user.id, refresh.token, refresh.family, refresh.expiresAt);
    setAuthCookies(req, res, config, accessToken, refresh.token);
    return accessToken;
  };

  // Default-deny auth middleware for protected routes
  const requireAuth = (req: Request, res: Response, next: NextFunction): void => {
    const cookieToken = req.cookies?.[ACCESS_COOKIE_NAME];
    const authHeader = req.headers.authorization;
    const bearerToken =
      typeof authHeader === 'string' && authHeader.startsWith('Bearer ')
        ? authHeader.slice(7).trim()
        : undefined;
    const rawToken = typeof cookieToken === 'string' && cookieToken ? cookieToken : bearerToken;

    if (!rawToken) {
      res.status(401).json({ error: 'Authentication required', code: 'UNAUTHENTICATED' });
      return;
    }

    try {
      const payload = verifyAccessToken(config, rawToken);
      const user = store.findUserById(payload.sub);
      if (!user || !user.isActive || user.tokenVersion !== payload.tv) {
        clearAuthCookies(req, res);
        res.status(401).json({ error: 'Session expired or deactivated', code: 'SESSION_INVALID' });
        return;
      }
      req.user = user;
      next();
    } catch {
      res.status(401).json({ error: 'Invalid or expired session token', code: 'TOKEN_INVALID' });
    }
  };

  const requireRole = (...roles: Role[]) => {
    return (req: Request, res: Response, next: NextFunction): void => {
      if (!req.user) {
        res.status(401).json({ error: 'Authentication required', code: 'UNAUTHENTICATED' });
        return;
      }
      if (!roles.includes(req.user.role)) {
        res.status(403).json({ error: 'You do not have permission to perform this action', code: 'FORBIDDEN' });
        return;
      }
      next();
    };
  };

  const api = express.Router();

  // --- Public routes ---
  api.get('/health', (_req, res) => {
    res.json({
      status: 'ok',
      mode: 'preview-atomic-store',
      timestamp: new Date().toISOString(),
    });
  });

  api.get('/auth/bootstrap-status', (_req, res) => {
    res.json({
      adminSetupRequired: !store.hasAnyAdmin() && !config.admin.password,
    });
  });

  // One-time admin claim route when ADMIN_PASSWORD is unset in env
  api.post('/auth/setup-admin', authLimiter, async (req, res, next) => {
    try {
      if (config.admin.password || store.hasAnyAdmin()) {
        res.status(409).json({ error: 'Admin account is already configured', code: 'ADMIN_ALREADY_CONFIGURED' });
        return;
      }
      const input = setupAdminSchema.parse(req.body);
      const user = await store.createAdminOnce({
        name: input.name,
        email: input.email,
        password: input.password,
      });
      const accessToken = issueSession(req, res, user);
      res.status(201).json({ user: toUserDTO(user), accessToken });
    } catch (err) {
      next(err);
    }
  });

  api.post('/auth/register', authLimiter, async (req, res, next) => {
    try {
      const input = registerSchema.parse(req.body);
      // Explicitly pick fields — role is strictly student or interviewer, never admin
      const user = await store.createUser({
        name: input.name,
        email: input.email,
        password: input.password,
        role: input.role,
        bio: input.bio ?? '',
        specialties: input.role === 'interviewer' ? input.specialties ?? [] : [],
      });
      const accessToken = issueSession(req, res, user);
      res.status(201).json({ user: toUserDTO(user), accessToken });
    } catch (err) {
      next(err);
    }
  });

  api.post('/auth/login', authLimiter, async (req, res, next) => {
    try {
      const input = loginSchema.parse(req.body);
      const user = store.findUserByEmail(input.email);

      if (user?.lockUntil && new Date(user.lockUntil).getTime() > Date.now()) {
        res.status(423).json({
          error: 'Account temporarily locked after repeated failed attempts. Try again later.',
          code: 'ACCOUNT_LOCKED',
        });
        return;
      }

      // Constant-time bcrypt comparison even when the email does not exist
      const validPassword = await verifyPassword(input.password, user?.passwordHash ?? null);
      if (!user || !validPassword) {
        if (user) {
          store.recordFailedLogin(user.id);
        }
        res.status(401).json({ error: 'Invalid email or password', code: 'INVALID_CREDENTIALS' });
        return;
      }

      if (!user.isActive) {
        res.status(403).json({ error: 'This account has been deactivated', code: 'ACCOUNT_DEACTIVATED' });
        return;
      }

      store.resetFailedLogins(user.id);
      const accessToken = issueSession(req, res, user);
      res.json({ user: toUserDTO(user), accessToken });
    } catch (err) {
      next(err);
    }
  });

  api.post('/auth/refresh', authLimiter, (req, res) => {
    const rawRefresh = req.cookies?.[REFRESH_COOKIE_NAME];
    if (typeof rawRefresh !== 'string' || !rawRefresh) {
      res.status(401).json({ error: 'Refresh token missing', code: 'REFRESH_MISSING' });
      return;
    }

    try {
      const payload = verifyRefreshToken(config, rawRefresh);
      const user = store.findUserById(payload.sub);
      if (!user || !user.isActive || user.tokenVersion !== payload.tv) {
        clearAuthCookies(req, res);
        res.status(401).json({ error: 'Session is no longer valid', code: 'SESSION_INVALID' });
        return;
      }

      const consumed = store.consumeRefreshToken(user.id, rawRefresh);
      if (!consumed.valid) {
        if (consumed.reuseDetected) {
          // Reuse detection: revoke all tokens for this user
          store.revokeAllTokens(user.id);
          logger.warn({ userId: user.id }, 'Refresh token reuse detected; revoked all sessions');
        }
        clearAuthCookies(req, res);
        res.status(401).json({ error: 'Refresh token is invalid or reused', code: 'REFRESH_INVALID' });
        return;
      }

      const accessToken = issueSession(req, res, user, consumed.family);
      res.json({ user: toUserDTO(user), accessToken });
    } catch {
      clearAuthCookies(req, res);
      res.status(401).json({ error: 'Invalid refresh token', code: 'REFRESH_INVALID' });
    }
  });

  // --- Everything below requires authentication (default-deny) ---
  api.use(requireAuth);

  api.post('/auth/logout', (req, res) => {
    const rawRefresh = req.cookies?.[REFRESH_COOKIE_NAME];
    if (typeof rawRefresh === 'string' && rawRefresh && req.user) {
      try {
        const payload = verifyRefreshToken(config, rawRefresh);
        store.revokeRefreshFamily(req.user.id, payload.fam);
      } catch {
        store.revokeAllTokens(req.user.id);
      }
    }
    clearAuthCookies(req, res);
    res.json({ ok: true });
  });

  api.get('/auth/me', (req, res) => {
    res.json({ user: toUserDTO(req.user!) });
  });

  // --- Interviewers & Slots ---
  api.get('/interviewers', (_req, res) => {
    res.json({ interviewers: store.listInterviewers() });
  });

  api.get('/slots', (req, res, next) => {
    try {
      const query = listSlotsQuerySchema.parse(req.query);
      const slots = store.listSlots({
        date: query.date,
        topic: query.topic,
        interviewerId: query.interviewerId,
        includeBooked: query.includeBooked === 'true',
      });
      res.json({ slots });
    } catch (err) {
      next(err);
    }
  });

  api.get('/slots/mine', requireRole('interviewer'), (req, res) => {
    res.json({ slots: store.listInterviewerSlots(req.user!.id) });
  });

  api.post('/slots', requireRole('interviewer'), (req, res, next) => {
    try {
      const input = createSlotSchema.parse(req.body);
      const slot = store.createSlot({
        interviewerId: req.user!.id,
        title: input.title,
        startTime: input.startTime,
        durationMinutes: input.durationMinutes,
        topic: input.topic,
        meetingLink: input.meetingLink ?? null,
      });
      res.status(201).json({ slot });
    } catch (err) {
      next(err);
    }
  });

  api.put('/slots/:id', requireRole('interviewer'), (req, res, next) => {
    try {
      const { id } = idParamSchema.parse(req.params);
      const patch = updateSlotSchema.parse(req.body);
      const slot = store.updateSlot(id, req.user!.id, patch);
      res.json({ slot });
    } catch (err) {
      next(err);
    }
  });

  api.delete('/slots/:id', requireRole('interviewer'), (req, res, next) => {
    try {
      const { id } = idParamSchema.parse(req.params);
      store.deleteSlot(id, req.user!.id);
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  // --- Bookings ---
  api.post('/bookings', bookingLimiter, requireRole('student'), async (req, res, next) => {
    try {
      const input = createBookingSchema.parse(req.body);
      const booking = await store.createBookingAtomic({
        slotId: input.slotId,
        studentId: req.user!.id,
        notes: input.notes,
      });

      const interviewerNotif = store.createNotification({
        userId: booking.interviewerId,
        type: 'booking_created',
        title: 'New booking request',
        message: `${req.user!.name} requested "${booking.slotTitle}" (${booking.topic}).`,
        bookingId: booking.id,
      });
      emitNotification(booking.interviewerId, interviewerNotif);

      const studentNotif = store.createNotification({
        userId: booking.studentId,
        type: 'booking_created',
        title: 'Booking submitted',
        message: `Waiting for ${booking.interviewerName} to confirm "${booking.slotTitle}".`,
        bookingId: booking.id,
      });
      emitNotification(booking.studentId, studentNotif);

      res.status(201).json({ booking });
    } catch (err) {
      next(err);
    }
  });

  api.get('/bookings/mine', requireRole('student', 'interviewer'), (req, res, next) => {
    try {
      const query = listBookingsQuerySchema.parse(req.query);
      const bookings = store.listBookingsForUser(req.user!.id, req.user!.role, query.status);
      res.json({ bookings });
    } catch (err) {
      next(err);
    }
  });

  api.get('/bookings/:id', requireRole('student', 'interviewer'), (req, res, next) => {
    try {
      const { id } = idParamSchema.parse(req.params);
      const booking = store.getRawBooking(id);
      if (!booking || (booking.studentId !== req.user!.id && booking.interviewerId !== req.user!.id)) {
        res.status(404).json({ error: 'Booking not found' });
        return;
      }
      res.json({ booking: store.toBookingDTO(booking) });
    } catch (err) {
      next(err);
    }
  });

  const handleBookingTransition = (action: BookingAction) => {
    return async (req: Request, res: Response, next: NextFunction) => {
      try {
        const { id } = idParamSchema.parse(req.params);
        const body = action === 'cancel' ? cancelBookingSchema.parse(req.body ?? {}) : {};
        const raw = store.getRawBooking(id);
        if (!raw) {
          res.status(404).json({ error: 'Booking not found' });
          return;
        }

        const isStudentOwner = raw.studentId === req.user!.id;
        const isInterviewerOwner = raw.interviewerId === req.user!.id;

        // IDOR rule: foreign users always receive 404, never 403
        if (!isStudentOwner && !isInterviewerOwner) {
          res.status(404).json({ error: 'Booking not found' });
          return;
        }

        const check = checkBookingTransition({
          currentStatus: raw.status,
          action,
          actorRole: req.user!.role,
          isStudentOwner,
          isInterviewerOwner,
        });

        if (!check.allowed || !check.nextStatus) {
          res.status(check.httpStatus ?? 409).json({ error: check.reason ?? 'Invalid transition' });
          return;
        }

        const updated = await store.transitionBookingStatus({
          bookingId: raw.id,
          expectedStatus: raw.status,
          nextStatus: check.nextStatus,
          changedBy: req.user!.id,
          cancellationReason: 'reason' in body ? body.reason : undefined,
        });

        const student = store.findUserById(updated.studentId);
        const interviewer = store.findUserById(updated.interviewerId);

        if (action === 'confirm') {
          const notif = store.createNotification({
            userId: updated.studentId,
            type: 'booking_confirmed',
            title: 'Booking confirmed',
            message: `${interviewer?.name ?? 'Your interviewer'} confirmed "${updated.slotTitle}".`,
            bookingId: updated.id,
          });
          emitNotification(updated.studentId, notif);
          if (student) {
            await emailService.send({
              to: student.email,
              subject: `Confirmed: ${updated.slotTitle}`,
              text: `Hi ${student.name},\n\nYour ${updated.topic} mock interview with ${interviewer?.name ?? 'your interviewer'} is confirmed for ${new Date(updated.startTime).toUTCString()}.`,
              kind: 'confirm',
            });
          }
        } else if (action === 'cancel') {
          const recipientId = isStudentOwner ? updated.interviewerId : updated.studentId;
          const recipient = store.findUserById(recipientId);
          const notif = store.createNotification({
            userId: recipientId,
            type: 'booking_cancelled',
            title: 'Booking cancelled',
            message: `${req.user!.name} cancelled "${updated.slotTitle}".`,
            bookingId: updated.id,
          });
          emitNotification(recipientId, notif);
          if (recipient) {
            await emailService.send({
              to: recipient.email,
              subject: `Cancelled: ${updated.slotTitle}`,
              text: `Hi ${recipient.name},\n\nThe ${updated.topic} mock interview scheduled for ${new Date(updated.startTime).toUTCString()} was cancelled by ${req.user!.name}.`,
              kind: 'cancel',
            });
          }
        } else if (action === 'complete') {
          const notif = store.createNotification({
            userId: updated.studentId,
            type: 'booking_completed',
            title: 'Interview completed',
            message: `"${updated.slotTitle}" is marked complete. Structured feedback will follow shortly.`,
            bookingId: updated.id,
          });
          emitNotification(updated.studentId, notif);
        }

        res.json({ booking: updated });
      } catch (err) {
        next(err);
      }
    };
  };

  api.patch('/bookings/:id/confirm', requireRole('interviewer'), handleBookingTransition('confirm'));
  api.patch('/bookings/:id/cancel', requireRole('student', 'interviewer'), handleBookingTransition('cancel'));
  api.patch('/bookings/:id/complete', requireRole('interviewer'), handleBookingTransition('complete'));

  // --- Feedback ---
  api.post('/bookings/:id/feedback', feedbackLimiter, requireRole('interviewer'), async (req, res, next) => {
    try {
      const { id } = idParamSchema.parse(req.params);
      const input = createFeedbackSchema.parse(req.body);
      const feedback = store.createFeedback({
        bookingId: id,
        interviewerId: req.user!.id,
        scores: input.scores,
        strengths: input.strengths,
        improvements: input.improvements,
        comments: input.comments,
      });

      const notif = store.createNotification({
        userId: feedback.studentId,
        type: 'feedback_received',
        title: 'New feedback received',
        message: `${req.user!.name} scored your ${feedback.topic} session (${feedback.overallScore}/10).`,
        bookingId: feedback.bookingId,
      });
      emitNotification(feedback.studentId, notif);

      const student = store.findUserById(feedback.studentId);
      if (student) {
        await emailService.send({
          to: student.email,
          subject: `Feedback ready for your ${feedback.topic} interview`,
          text: `Hi ${student.name},\n\nYour structured feedback from ${req.user!.name} is now available (Overall ${feedback.overallScore}/10).`,
          kind: 'feedback',
        });
      }

      res.status(201).json({ feedback });
    } catch (err) {
      next(err);
    }
  });

  api.get('/bookings/:id/feedback', requireRole('student', 'interviewer'), (req, res, next) => {
    try {
      const { id } = idParamSchema.parse(req.params);
      const feedback = store.getFeedbackForBooking(id, req.user!.id);
      res.json({ feedback });
    } catch (err) {
      next(err);
    }
  });

  // --- Progress ---
  api.get('/progress/me', requireRole('student'), (req, res) => {
    res.json({ progress: store.getProgressForStudent(req.user!.id) });
  });

  // --- Notifications ---
  api.get('/notifications', (req, res) => {
    res.json(store.listNotifications(req.user!.id));
  });

  api.patch('/notifications/read-all', (req, res) => {
    res.json({ updated: store.markAllNotificationsRead(req.user!.id) });
  });

  api.patch('/notifications/:id/read', (req, res, next) => {
    try {
      const { id } = idParamSchema.parse(req.params);
      const notification = store.markNotificationRead(id, req.user!.id);
      res.json({ notification });
    } catch (err) {
      next(err);
    }
  });

  // --- Admin ---
  api.get('/admin/users', requireRole('admin'), (req, res, next) => {
    try {
      const query = adminUsersQuerySchema.parse(req.query);
      const users = store.listAdminUsers({
        search: query.search,
        role: query.role,
        isActive: query.isActive === undefined ? undefined : query.isActive === 'true',
      });
      res.json({ users });
    } catch (err) {
      next(err);
    }
  });

  api.patch('/admin/users/:id', requireRole('admin'), (req, res, next) => {
    try {
      const { id } = idParamSchema.parse(req.params);
      const input = adminUpdateUserSchema.parse(req.body);
      if (id === req.user!.id && !input.isActive) {
        res.status(409).json({ error: 'Administrators cannot deactivate their own account' });
        return;
      }
      const user = store.setUserActive(id, input.isActive);
      res.json({ user });
    } catch (err) {
      next(err);
    }
  });

  api.get('/admin/stats', requireRole('admin'), (_req, res) => {
    res.json({ stats: store.getAdminStats() });
  });

  api.get('/emails/outbox', requireRole('admin'), (_req, res) => {
    res.json({ emails: emailService.getOutbox() });
  });

  // Default 404 for unknown API paths
  api.use((_req, res) => {
    res.status(404).json({ error: 'Endpoint not found', code: 'NOT_FOUND' });
  });

  app.use('/api', api);

  // Global error handler: never leak stack traces, queries, or internal file paths
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof ZodError) {
      res.status(400).json({
        error: 'Validation failed',
        code: 'VALIDATION_ERROR',
        details: formatZodIssues(err),
      });
      return;
    }

    if (err instanceof StoreError) {
      res.status(err.statusCode).json({
        error: err.message,
        code: err.code,
      });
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

    logger.error({ err: err instanceof Error ? err.message : 'Unhandled error' }, 'Unhandled API error');
    res.status(500).json({ error: 'An unexpected server error occurred', code: 'INTERNAL_ERROR' });
  });

  return app;
}
