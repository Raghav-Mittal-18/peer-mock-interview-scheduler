import express from 'express';
import cookieParser from 'cookie-parser';
import cors from 'cors';
import helmet from 'helmet';
import type { Logger } from 'pino';
import type { BackendConfig } from './config/env.ts';
import type { BackendEmailService } from './utils/email.ts';
import { UserModel } from './models/User.ts';
import { SlotModel } from './models/Slot.ts';
import { BookingModel } from './models/Booking.ts';
import { FeedbackModel } from './models/Feedback.ts';
import { CronLockModel, NotificationModel } from './models/Notification.ts';
import {
  ACCESS_COOKIE,
  REFRESH_COOKIE,
  csrfGuard,
  isOriginAllowedForRequest,
  sanitizeNoSql,
} from './middleware/sanitize.ts';
import {
  authRateLimiter,
  bookingRateLimiter,
  feedbackRateLimiter,
  globalRateLimiter,
} from './middleware/rateLimit.ts';
import { requireAuth, requireRole } from './middleware/auth.ts';
import { validateBody, validateParams, validateQuery } from './middleware/validate.ts';
import { HttpError, createErrorHandler } from './middleware/errorHandler.ts';
import {
  hashPassword,
  sha256,
  signAccessToken,
  signRefreshToken,
  verifyPassword,
  verifyRefreshToken,
} from './utils/jwt.ts';
import {
  serializeFeedback,
  serializeNotification,
  serializePublicInterviewer,
  serializeSlot,
  serializeUser,
  type LeanBooking,
  type LeanFeedback,
  type LeanNotification,
  type LeanSlot,
  type LeanUser,
} from './utils/dto.ts';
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
} from '../../shared/validation.ts';
import { checkBookingTransition } from '../../shared/stateMachine.ts';
import {
  aggregateStudentProgressInMongo,
  bookSlotAtomicallyInMongo,
  buildAdminStatsInMongo,
  hydrateBookingsInMongo,
} from './services/mongoServices.ts';

const SETUP_ADMIN_LOCK = 'setup-admin-claim';
const NOTIFICATIONS_LIMIT = 100;

function isHttpsRequest(req: express.Request): boolean {
  const forwardedProto = req.headers['x-forwarded-proto'];
  if (typeof forwardedProto === 'string') {
    return forwardedProto.split(',')[0].trim().toLowerCase() === 'https';
  }
  return req.secure;
}

function cookieAttributes(req: express.Request, maxAgeSec: number): string {
  const secure = isHttpsRequest(req);
  if (secure) {
    return `Path=/; HttpOnly; Secure; SameSite=None; Partitioned; Max-Age=${maxAgeSec}`;
  }
  return `Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSec}`;
}

function setCookies(
  req: express.Request,
  res: express.Response,
  accessToken: string,
  refreshToken: string,
  accessSec: number,
  refreshSec: number,
) {
  res.append('Set-Cookie', `${ACCESS_COOKIE}=${encodeURIComponent(accessToken)}; ${cookieAttributes(req, accessSec)}`);
  res.append('Set-Cookie', `${REFRESH_COOKIE}=${encodeURIComponent(refreshToken)}; ${cookieAttributes(req, refreshSec)}`);
}

function clearCookies(req: express.Request, res: express.Response) {
  const suffix = cookieAttributes(req, 0);
  res.append('Set-Cookie', `${ACCESS_COOKIE}=; ${suffix}`);
  res.append('Set-Cookie', `${REFRESH_COOKIE}=; ${suffix}`);
}

export function createBackendApp(params: {
  config: BackendConfig;
  emailService: BackendEmailService;
  logger: Logger;
  emitNotification?: (userId: string, payload: unknown) => void;
}) {
  const { config, emailService, logger } = params;
  const emitNotification = params.emitNotification ?? (() => undefined);

  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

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

  app.use((req, res, next) => {
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=()');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    if (req.path.startsWith('/api')) {
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
      res.setHeader('Pragma', 'no-cache');
    }
    next();
  });

  app.use(
    cors({
      origin: (origin, cb) => {
        if (!origin || config.allowedOrigins.includes(origin.trim().replace(/\/+$/, ''))) {
          cb(null, true);
          return;
        }
        cb(null, false);
      },
      credentials: true,
      methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
      allowedHeaders: ['Content-Type', 'Authorization', 'X-Requested-With'],
    }),
  );

  app.use(express.json({ limit: '64kb' }));
  app.use(express.urlencoded({ extended: false, limit: '32kb' }));
  app.use(cookieParser());
  app.use('/api', globalRateLimiter, sanitizeNoSql, csrfGuard(config));

  const api = express.Router();

  // Public health check
  api.get('/health', (_req, res) => {
    res.json({ status: 'ok', mode: 'mongodb', timestamp: new Date().toISOString() });
  });

  api.get('/auth/bootstrap-status', async (_req, res, next) => {
    try {
      const hasAdmin = Boolean(await UserModel.exists({ role: 'admin' }));
      res.json({
        adminSetupRequired: !hasAdmin && !config.admin.password,
      });
    } catch (err) {
      next(err);
    }
  });

  api.post('/auth/setup-admin', authRateLimiter, validateBody(setupAdminSchema), async (req, res, next) => {
    try {
      if (config.admin.password) {
        throw new HttpError(409, 'Admin account is already configured', 'ADMIN_ALREADY_CONFIGURED');
      }
      const owner = `setup-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
      const now = new Date();
      const lock = await CronLockModel.findOneAndUpdate(
        { name: SETUP_ADMIN_LOCK, $or: [{ lockedUntil: { $lt: now } }, { owner }] },
        { $set: { owner, lockedUntil: new Date(now.getTime() + 30_000) } },
        { upsert: true, new: true },
      ).catch((err: unknown) => {
        if (typeof err === 'object' && err !== null && 'code' in err && (err as { code?: number }).code === 11000) {
          return null;
        }
        throw err;
      });

      if (!lock || lock.owner !== owner) {
        throw new HttpError(409, 'Admin setup is already in progress', 'ADMIN_ALREADY_CONFIGURED');
      }

      try {
        const hasAdmin = Boolean(await UserModel.exists({ role: 'admin' }));
        if (hasAdmin) {
          throw new HttpError(409, 'Admin account is already configured', 'ADMIN_ALREADY_CONFIGURED');
        }
        const { name, email, password } = req.body;
        const passwordHash = await hashPassword(password);
        const user = await UserModel.create({
          name,
          email,
          passwordHash,
          role: 'admin',
          bio: 'Platform administrator.',
          isActive: true,
        });

        const accessToken = signAccessToken(config, { id: String(user._id), role: user.role, tokenVersion: user.tokenVersion });
        const refresh = signRefreshToken(config, { id: String(user._id), tokenVersion: user.tokenVersion });
        await UserModel.updateOne(
          { _id: user._id },
          { $push: { refreshTokenHashes: { hash: sha256(refresh.token), family: refresh.family, expiresAt: refresh.expiresAt } } },
        );

        setCookies(req, res, accessToken, refresh.token, config.accessTokenTtlSec, config.refreshTokenTtlSec);
        res.status(201).json({ user: serializeUser(user.toObject() as unknown as LeanUser), accessToken });
      } finally {
        await CronLockModel.deleteOne({ name: SETUP_ADMIN_LOCK, owner });
      }
    } catch (err) {
      next(err);
    }
  });

  // Auth routes
  api.post('/auth/register', authRateLimiter, validateBody(registerSchema), async (req, res, next) => {
    try {
      const { name, email, password, role, bio, specialties } = req.body;
      const existing = await UserModel.findOne({ email }).lean();
      if (existing) throw new HttpError(409, 'An account with this email already exists', 'EMAIL_EXISTS');

      const passwordHash = await hashPassword(password);
      const user = await UserModel.create({
        name,
        email,
        passwordHash,
        role,
        bio: bio ?? '',
        specialties: role === 'interviewer' ? specialties ?? [] : [],
        isActive: true,
      });

      const accessToken = signAccessToken(config, { id: String(user._id), role: user.role, tokenVersion: user.tokenVersion });
      const refresh = signRefreshToken(config, { id: String(user._id), tokenVersion: user.tokenVersion });
      await UserModel.updateOne(
        { _id: user._id },
        { $push: { refreshTokenHashes: { hash: sha256(refresh.token), family: refresh.family, expiresAt: refresh.expiresAt } } },
      );

      setCookies(req, res, accessToken, refresh.token, config.accessTokenTtlSec, config.refreshTokenTtlSec);
      res.status(201).json({
        user: serializeUser(user.toObject() as unknown as LeanUser),
        accessToken,
      });
    } catch (err) {
      next(err);
    }
  });

  api.post('/auth/login', authRateLimiter, validateBody(loginSchema), async (req, res, next) => {
    try {
      const { email, password } = req.body;
      const user = await UserModel.findOne({ email }).select('+passwordHash');
      if (user?.lockUntil && user.lockUntil.getTime() > Date.now()) {
        throw new HttpError(423, 'Account temporarily locked after repeated failures', 'ACCOUNT_LOCKED');
      }

      const valid = await verifyPassword(password, user?.passwordHash ?? null);
      if (!user || !valid) {
        if (user) {
          const updated = await UserModel.findByIdAndUpdate(
            user._id,
            { $inc: { failedLoginAttempts: 1 } },
            { new: true },
          ).select('failedLoginAttempts');
          if ((updated?.failedLoginAttempts ?? 0) >= 5) {
            await UserModel.updateOne(
              { _id: user._id },
              { $set: { lockUntil: new Date(Date.now() + 15 * 60_000) } },
            );
          }
        }
        throw new HttpError(401, 'Invalid email or password', 'INVALID_CREDENTIALS');
      }

      if (!user.isActive) throw new HttpError(403, 'This account has been deactivated', 'ACCOUNT_DEACTIVATED');

      const accessToken = signAccessToken(config, { id: String(user._id), role: user.role, tokenVersion: user.tokenVersion });
      const refresh = signRefreshToken(config, { id: String(user._id), tokenVersion: user.tokenVersion });
      await UserModel.updateOne(
        { _id: user._id },
        {
          $set: { failedLoginAttempts: 0, lockUntil: null },
          $push: { refreshTokenHashes: { $each: [{ hash: sha256(refresh.token), family: refresh.family, expiresAt: refresh.expiresAt }], $slice: -10 } },
        },
      );

      setCookies(req, res, accessToken, refresh.token, config.accessTokenTtlSec, config.refreshTokenTtlSec);
      res.json({
        user: serializeUser(user.toObject() as unknown as LeanUser),
        accessToken,
      });
    } catch (err) {
      next(err);
    }
  });

  api.post('/auth/refresh', authRateLimiter, async (req, res) => {
    const raw = req.cookies?.[REFRESH_COOKIE];
    if (typeof raw !== 'string' || !raw) {
      res.status(401).json({ error: 'Refresh token missing', code: 'REFRESH_MISSING' });
      return;
    }
    try {
      const payload = verifyRefreshToken(config, raw);
      const tokenHash = sha256(raw);

      // Atomic consume-and-remove prevents concurrent double-refresh races
      const consumedUser = await UserModel.findOneAndUpdate(
        {
          _id: payload.sub,
          isActive: true,
          tokenVersion: payload.tv,
          refreshTokenHashes: {
            $elemMatch: { hash: tokenHash, expiresAt: { $gt: new Date() } },
          },
        },
        {
          $pull: { refreshTokenHashes: { hash: tokenHash } },
        },
        { new: true },
      ).select('name email role bio avatarUrl specialties isActive tokenVersion createdAt');

      if (!consumedUser) {
        const existing = await UserModel.findById(payload.sub).select('isActive tokenVersion').lean();
        if (existing && existing.isActive && existing.tokenVersion === payload.tv) {
          // Valid JWT refresh token not in active store => reuse detected: revoke all sessions
          await UserModel.updateOne({ _id: payload.sub }, { $set: { refreshTokenHashes: [] }, $inc: { tokenVersion: 1 } });
          logger.warn({ userId: payload.sub }, 'Refresh token reuse detected; revoked all sessions');
        }
        clearCookies(req, res);
        res.status(401).json({ error: 'Refresh token is invalid or reused', code: 'REFRESH_INVALID' });
        return;
      }

      const refresh = signRefreshToken(config, { id: String(consumedUser._id), tokenVersion: consumedUser.tokenVersion }, payload.fam);
      const accessToken = signAccessToken(config, { id: String(consumedUser._id), role: consumedUser.role, tokenVersion: consumedUser.tokenVersion });
      await UserModel.updateOne(
        { _id: consumedUser._id },
        {
          $push: {
            refreshTokenHashes: {
              $each: [{ hash: sha256(refresh.token), family: refresh.family, expiresAt: refresh.expiresAt }],
              $slice: -10,
            },
          },
        },
      );

      setCookies(req, res, accessToken, refresh.token, config.accessTokenTtlSec, config.refreshTokenTtlSec);
      res.json({ user: serializeUser(consumedUser.toObject() as unknown as LeanUser), accessToken });
    } catch {
      clearCookies(req, res);
      res.status(401).json({ error: 'Invalid refresh token', code: 'REFRESH_INVALID' });
    }
  });

  // Protected routes (default-deny)
  api.use(requireAuth(config));

  api.post('/auth/logout', async (req, res) => {
    const rawRefresh = req.cookies?.[REFRESH_COOKIE];
    if (typeof rawRefresh === 'string' && rawRefresh) {
      try {
        const payload = verifyRefreshToken(config, rawRefresh);
        await UserModel.updateOne(
          { _id: req.authUser!.id },
          { $pull: { refreshTokenHashes: { family: payload.fam } } },
        );
      } catch {
        await UserModel.updateOne(
          { _id: req.authUser!.id },
          { $set: { refreshTokenHashes: [] }, $inc: { tokenVersion: 1 } },
        );
      }
    }
    clearCookies(req, res);
    res.json({ ok: true });
  });

  api.get('/auth/me', async (req, res, next) => {
    try {
      const user = await UserModel.findById(req.authUser!.id)
        .select('name email role bio avatarUrl specialties isActive createdAt')
        .lean();
      if (!user) throw new HttpError(404, 'User not found');
      res.json({ user: serializeUser(user as unknown as LeanUser) });
    } catch (err) {
      next(err);
    }
  });

  // Interviewers & Slots
  api.get('/interviewers', async (_req, res, next) => {
    try {
      const interviewers = await UserModel.find({ role: 'interviewer', isActive: true })
        .select('name email role bio avatarUrl specialties isActive createdAt')
        .sort({ name: 1 })
        .lean();
      res.json({
        interviewers: interviewers.map((i) => serializePublicInterviewer(i as unknown as LeanUser)),
      });
    } catch (err) {
      next(err);
    }
  });

  api.get('/slots', validateQuery(listSlotsQuerySchema), async (req, res, next) => {
    try {
      const activeInterviewers = await UserModel.find({ role: 'interviewer', isActive: true })
        .select('name avatarUrl specialties')
        .lean();
      const interviewerMap = new Map(
        activeInterviewers.map((u) => [String(u._id), u as unknown as LeanUser]),
      );
      const activeIds = activeInterviewers.map((u) => u._id);

      const filter: Record<string, unknown> = {
        interviewerId: { $in: activeIds },
      };
      if (req.query.includeBooked !== 'true') filter.isBooked = false;
      if (req.query.topic) filter.topic = String(req.query.topic);
      if (req.query.interviewerId) {
        if (!interviewerMap.has(String(req.query.interviewerId))) {
          res.json({ slots: [] });
          return;
        }
        filter.interviewerId = String(req.query.interviewerId);
      }
      if (typeof req.query.date === 'string') {
        const start = new Date(`${req.query.date}T00:00:00.000Z`);
        const end = new Date(`${req.query.date}T23:59:59.999Z`);
        filter.startTime = { $gte: start, $lte: end };
      }

      const slots = await SlotModel.find(filter).select('-meetingLink').sort({ startTime: 1 }).lean();
      res.json({
        slots: slots.map((s) =>
          serializeSlot(s as unknown as LeanSlot, interviewerMap.get(String(s.interviewerId)), false),
        ),
      });
    } catch (err) {
      next(err);
    }
  });

  api.get('/slots/mine', requireRole('interviewer'), async (req, res, next) => {
    try {
      const [me, slots] = await Promise.all([
        UserModel.findById(req.authUser!.id).select('name avatarUrl specialties').lean(),
        SlotModel.find({ interviewerId: req.authUser!.id }).sort({ startTime: 1 }).lean(),
      ]);
      res.json({
        slots: slots.map((s) => serializeSlot(s as unknown as LeanSlot, me as unknown as LeanUser, true)),
      });
    } catch (err) {
      next(err);
    }
  });

  api.post('/slots', requireRole('interviewer'), validateBody(createSlotSchema), async (req, res, next) => {
    try {
      const { title, startTime, durationMinutes, topic, meetingLink } = req.body;
      const start = new Date(startTime);
      if (Number.isNaN(start.getTime())) throw new HttpError(400, 'Invalid start time');
      if (start.getTime() < Date.now() - 60_000) throw new HttpError(400, 'Slot start time must be in the future');
      const end = new Date(start.getTime() + durationMinutes * 60_000);

      const overlap = await SlotModel.exists({
        interviewerId: req.authUser!.id,
        startTime: { $lt: end },
        endTime: { $gt: start },
      });
      if (overlap) throw new HttpError(409, 'This slot overlaps with one of your existing slots', 'SLOT_OVERLAP');

      const [slot, me] = await Promise.all([
        SlotModel.create({
          interviewerId: req.authUser!.id,
          title,
          startTime: start,
          endTime: end,
          durationMinutes,
          topic,
          meetingLink: meetingLink ?? null,
        }),
        UserModel.findById(req.authUser!.id).select('name avatarUrl specialties').lean(),
      ]);
      res.status(201).json({
        slot: serializeSlot(slot.toObject() as unknown as LeanSlot, me as unknown as LeanUser, true),
      });
    } catch (err) {
      next(err);
    }
  });

  api.put('/slots/:id', requireRole('interviewer'), validateParams(idParamSchema), validateBody(updateSlotSchema), async (req, res, next) => {
    try {
      const slot = await SlotModel.findOne({ _id: req.params.id, interviewerId: req.authUser!.id });
      if (!slot) throw new HttpError(404, 'Slot not found');
      if (slot.isBooked) throw new HttpError(409, 'Booked slots cannot be modified', 'SLOT_BOOKED');

      const nextStart = req.body.startTime ? new Date(req.body.startTime) : slot.startTime;
      if (Number.isNaN(nextStart.getTime())) {
        throw new HttpError(400, 'Invalid start time');
      }
      if (nextStart.getTime() < Date.now() - 60_000) {
        throw new HttpError(400, 'Slot start time must be in the future');
      }
      const nextDur = req.body.durationMinutes ?? slot.durationMinutes;
      const nextEnd = new Date(nextStart.getTime() + nextDur * 60_000);
      const overlap = await SlotModel.exists({
        _id: { $ne: slot._id },
        interviewerId: req.authUser!.id,
        startTime: { $lt: nextEnd },
        endTime: { $gt: nextStart },
      });
      if (overlap) throw new HttpError(409, 'Updated time overlaps with another slot', 'SLOT_OVERLAP');

      if (req.body.title !== undefined) slot.title = req.body.title;
      if (req.body.topic !== undefined) slot.topic = req.body.topic;
      if (req.body.meetingLink !== undefined) slot.meetingLink = req.body.meetingLink;
      slot.startTime = nextStart;
      slot.endTime = nextEnd;
      slot.durationMinutes = nextDur;
      await slot.save();

      const me = await UserModel.findById(req.authUser!.id).select('name avatarUrl specialties').lean();
      res.json({ slot: serializeSlot(slot.toObject() as unknown as LeanSlot, me as unknown as LeanUser, true) });
    } catch (err) {
      next(err);
    }
  });

  api.delete('/slots/:id', requireRole('interviewer'), validateParams(idParamSchema), async (req, res, next) => {
    try {
      const slot = await SlotModel.findOne({ _id: req.params.id, interviewerId: req.authUser!.id });
      if (!slot) throw new HttpError(404, 'Slot not found');
      if (slot.isBooked) throw new HttpError(409, 'Cannot delete a slot with an active booking', 'SLOT_BOOKED');
      await slot.deleteOne();
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  // Bookings
  api.post('/bookings', bookingRateLimiter, requireRole('student'), validateBody(createBookingSchema), async (req, res, next) => {
    try {
      const booking = await bookSlotAtomicallyInMongo({
        slotId: req.body.slotId,
        studentId: req.authUser!.id,
        notes: req.body.notes ?? '',
      });

      const [interviewerNotif, studentNotif] = await Promise.all([
        NotificationModel.create({
          userId: booking.interviewerId,
          type: 'booking_created',
          title: 'New booking request',
          message: `${req.authUser!.name} requested "${booking.slotTitle}" (${booking.topic}).`,
          bookingId: booking.id,
        }),
        NotificationModel.create({
          userId: booking.studentId,
          type: 'booking_created',
          title: 'Booking submitted',
          message: `Waiting for ${booking.interviewerName} to confirm "${booking.slotTitle}".`,
          bookingId: booking.id,
        }),
      ]);

      emitNotification(booking.interviewerId, serializeNotification(interviewerNotif.toObject() as unknown as LeanNotification));
      emitNotification(booking.studentId, serializeNotification(studentNotif.toObject() as unknown as LeanNotification));
      res.status(201).json({ booking });
    } catch (err) {
      next(err);
    }
  });

  api.get('/bookings/mine', requireRole('student', 'interviewer'), validateQuery(listBookingsQuerySchema), async (req, res, next) => {
    try {
      const filter: Record<string, unknown> =
        req.authUser!.role === 'student'
          ? { studentId: req.authUser!.id }
          : { interviewerId: req.authUser!.id };
      if (req.query.status) filter.status = String(req.query.status);
      const raw = await BookingModel.find(filter).sort({ startTime: -1 }).lean();
      const bookings = await hydrateBookingsInMongo(raw as unknown as LeanBooking[]);
      res.json({ bookings });
    } catch (err) {
      next(err);
    }
  });

  api.get('/bookings/:id', requireRole('student', 'interviewer'), validateParams(idParamSchema), async (req, res, next) => {
    try {
      const raw = await BookingModel.findById(req.params.id).lean();
      if (!raw || (String(raw.studentId) !== req.authUser!.id && String(raw.interviewerId) !== req.authUser!.id)) {
        throw new HttpError(404, 'Booking not found');
      }
      const [booking] = await hydrateBookingsInMongo([raw as unknown as LeanBooking]);
      res.json({ booking });
    } catch (err) {
      next(err);
    }
  });

  const transitionRoute = (action: 'confirm' | 'cancel' | 'complete') => [
    requireRole(...(action === 'cancel' ? (['student', 'interviewer'] as const) : (['interviewer'] as const))),
    validateParams(idParamSchema),
    ...(action === 'cancel' ? [validateBody(cancelBookingSchema)] : []),
    async (req: express.Request, res: express.Response, next: express.NextFunction) => {
      try {
        const booking = await BookingModel.findById(req.params.id).lean();
        if (!booking) throw new HttpError(404, 'Booking not found');
        const isStudentOwner = String(booking.studentId) === req.authUser!.id;
        const isInterviewerOwner = String(booking.interviewerId) === req.authUser!.id;
        if (!isStudentOwner && !isInterviewerOwner) throw new HttpError(404, 'Booking not found');

        const check = checkBookingTransition({
          currentStatus: booking.status,
          action,
          actorRole: req.authUser!.role,
          isStudentOwner,
          isInterviewerOwner,
        });
        if (!check.allowed || !check.nextStatus) {
          throw new HttpError(check.httpStatus ?? 409, check.reason ?? 'Invalid transition');
        }

        const setFields: Record<string, unknown> = { status: check.nextStatus };
        if (action === 'cancel' && req.body?.reason) {
          setFields.cancellationReason = req.body.reason;
        }

        // Atomic status guard prevents concurrent confirm vs cancel race conditions
        const updatedDoc = await BookingModel.findOneAndUpdate(
          { _id: booking._id, status: booking.status },
          {
            $set: setFields,
            $push: {
              statusHistory: { status: check.nextStatus, changedBy: req.authUser!.id, at: new Date() },
            },
          },
          { new: true },
        ).lean();

        if (!updatedDoc) {
          throw new HttpError(409, 'Booking status changed concurrently. Please refresh and try again.', 'CONCURRENT_MODIFICATION');
        }

        if (check.nextStatus === 'Cancelled') {
          await SlotModel.updateOne(
            { _id: updatedDoc.slotId, activeBookingId: updatedDoc._id },
            { $set: { isBooked: false, activeBookingId: null } },
          );
        }

        const [hydrated] = await hydrateBookingsInMongo([updatedDoc as unknown as LeanBooking]);
        const recipientId = isStudentOwner ? String(updatedDoc.interviewerId) : String(updatedDoc.studentId);
        const recipient = await UserModel.findById(recipientId).select('name email').lean();

        if (recipient && (action === 'confirm' || action === 'cancel')) {
          await emailService.send(
            recipient.email,
            `${action === 'confirm' ? 'Confirmed' : 'Cancelled'}: ${hydrated.slotTitle}`,
            `Hi ${recipient.name},\n\nThe ${hydrated.topic} mock interview scheduled for ${new Date(hydrated.startTime).toUTCString()} is now ${hydrated.status}.`,
            action === 'confirm' ? 'confirm' : 'cancel',
          );
        }

        const notif = await NotificationModel.create({
          userId: recipientId,
          type: action === 'confirm' ? 'booking_confirmed' : action === 'cancel' ? 'booking_cancelled' : 'booking_completed',
          title: `Booking ${hydrated.status.toLowerCase()}`,
          message: `Your "${hydrated.slotTitle}" session is now ${hydrated.status}.`,
          bookingId: updatedDoc._id,
        });
        emitNotification(recipientId, serializeNotification(notif.toObject() as unknown as LeanNotification));
        res.json({ booking: hydrated });
      } catch (err) {
        next(err);
      }
    },
  ];

  api.patch('/bookings/:id/confirm', ...transitionRoute('confirm'));
  api.patch('/bookings/:id/cancel', ...transitionRoute('cancel'));
  api.patch('/bookings/:id/complete', ...transitionRoute('complete'));

  // Feedback
  api.post('/bookings/:id/feedback', feedbackRateLimiter, requireRole('interviewer'), validateParams(idParamSchema), validateBody(createFeedbackSchema), async (req, res, next) => {
    try {
      const booking = await BookingModel.findOne({ _id: req.params.id, interviewerId: req.authUser!.id }).lean();
      if (!booking) throw new HttpError(404, 'Booking not found');
      if (booking.status !== 'Completed') throw new HttpError(409, 'Feedback can only be submitted for completed bookings', 'BOOKING_NOT_COMPLETED');

      const { dsa, communication, projectKnowledge } = req.body.scores;
      const overallScore = Math.round(((dsa + communication + projectKnowledge) / 3) * 10) / 10;
      const feedback = await FeedbackModel.create({
        bookingId: booking._id,
        studentId: booking.studentId,
        interviewerId: booking.interviewerId,
        topic: booking.topic,
        scores: { dsa, communication, projectKnowledge },
        overallScore,
        strengths: req.body.strengths,
        improvements: req.body.improvements,
        comments: req.body.comments ?? '',
      });

      const [student, interviewer] = await Promise.all([
        UserModel.findById(booking.studentId).select('name email').lean(),
        UserModel.findById(booking.interviewerId).select('name').lean(),
      ]);

      const notif = await NotificationModel.create({
        userId: booking.studentId,
        type: 'feedback_received',
        title: 'New feedback received',
        message: `${req.authUser!.name} scored your ${booking.topic} session (${overallScore}/10).`,
        bookingId: booking._id,
      });
      emitNotification(String(booking.studentId), serializeNotification(notif.toObject() as unknown as LeanNotification));

      if (student) {
        await emailService.send(
          student.email,
          `Feedback ready for your ${booking.topic} interview`,
          `Hi ${student.name},\n\nYour structured feedback from ${req.authUser!.name} is now available (Overall ${overallScore}/10).`,
          'feedback',
        );
      }

      res.status(201).json({
        feedback: serializeFeedback({
          feedback: feedback.toObject() as unknown as LeanFeedback,
          studentName: student?.name,
          interviewerName: interviewer?.name ?? req.authUser!.name,
          sessionDate: booking.startTime,
        }),
      });
    } catch (err) {
      next(err);
    }
  });

  api.get('/bookings/:id/feedback', requireRole('student', 'interviewer'), validateParams(idParamSchema), async (req, res, next) => {
    try {
      const booking = await BookingModel.findById(req.params.id).lean();
      if (!booking || (String(booking.studentId) !== req.authUser!.id && String(booking.interviewerId) !== req.authUser!.id)) {
        throw new HttpError(404, 'Feedback not found');
      }
      const feedback = await FeedbackModel.findOne({ bookingId: booking._id }).lean();
      if (!feedback) throw new HttpError(404, 'Feedback has not been submitted yet');

      const [student, interviewer] = await Promise.all([
        UserModel.findById(booking.studentId).select('name').lean(),
        UserModel.findById(booking.interviewerId).select('name').lean(),
      ]);

      res.json({
        feedback: serializeFeedback({
          feedback: feedback as unknown as LeanFeedback,
          studentName: student?.name,
          interviewerName: interviewer?.name,
          sessionDate: booking.startTime,
        }),
      });
    } catch (err) {
      next(err);
    }
  });

  // Progress aggregation
  api.get('/progress/me', requireRole('student'), async (req, res, next) => {
    try {
      const progress = await aggregateStudentProgressInMongo(req.authUser!.id);
      res.json({ progress });
    } catch (err) {
      next(err);
    }
  });

  // Notifications
  api.get('/notifications', async (req, res, next) => {
    try {
      const [docs, unreadCount] = await Promise.all([
        NotificationModel.find({ userId: req.authUser!.id })
          .sort({ createdAt: -1 })
          .limit(NOTIFICATIONS_LIMIT)
          .lean(),
        NotificationModel.countDocuments({ userId: req.authUser!.id, read: false }),
      ]);
      res.json({
        notifications: docs.map((n) => serializeNotification(n as unknown as LeanNotification)),
        unreadCount,
      });
    } catch (err) {
      next(err);
    }
  });

  api.patch('/notifications/read-all', async (req, res, next) => {
    try {
      const result = await NotificationModel.updateMany(
        { userId: req.authUser!.id, read: false },
        { $set: { read: true } },
      );
      res.json({ updated: result.modifiedCount ?? 0 });
    } catch (err) {
      next(err);
    }
  });

  api.patch('/notifications/:id/read', validateParams(idParamSchema), async (req, res, next) => {
    try {
      const notification = await NotificationModel.findOneAndUpdate(
        { _id: req.params.id, userId: req.authUser!.id },
        { $set: { read: true } },
        { new: true },
      ).lean();
      if (!notification) throw new HttpError(404, 'Notification not found');
      res.json({ notification: serializeNotification(notification as unknown as LeanNotification) });
    } catch (err) {
      next(err);
    }
  });

  // Admin
  api.get('/admin/users', requireRole('admin'), validateQuery(adminUsersQuerySchema), async (req, res, next) => {
    try {
      const filter: Record<string, unknown> = {};
      if (req.query.role) filter.role = String(req.query.role);
      if (req.query.isActive !== undefined) filter.isActive = req.query.isActive === 'true';
      if (typeof req.query.search === 'string' && req.query.search.trim()) {
        const escaped = req.query.search.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        filter.$or = [{ name: new RegExp(escaped, 'i') }, { email: new RegExp(escaped, 'i') }];
      }
      const users = await UserModel.find(filter)
        .select('name email role bio avatarUrl specialties isActive createdAt')
        .sort({ createdAt: -1 })
        .lean();
      res.json({ users: users.map((u) => serializeUser(u as unknown as LeanUser)) });
    } catch (err) {
      next(err);
    }
  });

  api.patch('/admin/users/:id', requireRole('admin'), validateParams(idParamSchema), validateBody(adminUpdateUserSchema), async (req, res, next) => {
    try {
      if (req.params.id === req.authUser!.id && !req.body.isActive) {
        throw new HttpError(409, 'Administrators cannot deactivate their own account');
      }
      const update: Record<string, unknown> = { $set: { isActive: req.body.isActive } };
      if (!req.body.isActive) {
        update.$set = { isActive: false, refreshTokenHashes: [] };
        update.$inc = { tokenVersion: 1 };
      }
      const user = await UserModel.findByIdAndUpdate(req.params.id, update, { new: true })
        .select('name email role bio avatarUrl specialties isActive createdAt')
        .lean();
      if (!user) throw new HttpError(404, 'User not found');
      res.json({ user: serializeUser(user as unknown as LeanUser) });
    } catch (err) {
      next(err);
    }
  });

  api.get('/admin/stats', requireRole('admin'), async (_req, res, next) => {
    try {
      const stats = await buildAdminStatsInMongo();
      res.json({ stats });
    } catch (err) {
      next(err);
    }
  });

  api.get('/emails/outbox', requireRole('admin'), (_req, res) => {
    res.json({ emails: emailService.getOutbox() });
  });

  api.use((_req, res) => {
    res.status(404).json({ error: 'Endpoint not found', code: 'NOT_FOUND' });
  });

  app.use('/api', api);
  app.use(createErrorHandler(logger));
  return app;
}

export { isOriginAllowedForRequest };
