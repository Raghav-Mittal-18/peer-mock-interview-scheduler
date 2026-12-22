import { describe, expect, it, beforeEach } from 'vitest';
import request from 'supertest';
import http from 'node:http';
import { io as createClient } from 'socket.io-client';
import { loadConfig } from '../server/env.ts';
import { createLogger } from '../server/logger.ts';
import { PeerPrepStore } from '../server/store.ts';
import { EmailService } from '../server/email.ts';
import { createApiApp } from '../server/app.ts';
import { attachSocketServer } from '../server/sockets.ts';
import { runReminderSweep } from '../server/reminders.ts';

function buildTestContext(rateLimitMax?: { global?: number; auth?: number; booking?: number; feedback?: number }) {
  const config = loadConfig({
    NODE_ENV: 'test',
    PORT: '3000',
    APP_URL: 'http://localhost:3000',
  });
  const logger = createLogger('test');
  const store = new PeerPrepStore();
  const emailService = new EmailService(config, logger);
  const app = createApiApp({ config, store, emailService, logger, rateLimitMax });
  return { config, logger, store, emailService, app };
}

const STRONG_PASS = 'Sup3r!SecurePass99';

async function registerUser(
  app: ReturnType<typeof createApiApp>,
  email: string,
  role: 'student' | 'interviewer',
  name = 'Test User',
) {
  const res = await request(app)
    .post('/api/auth/register')
    .set('X-Requested-With', 'PeerPrep')
    .send({ name, email, password: STRONG_PASS, role });
  return { res, cookie: res.headers['set-cookie'], user: res.body.user, token: res.body.accessToken as string };
}

describe('PeerPrep API & Security Suite', () => {
  let ctx: ReturnType<typeof buildTestContext>;

  beforeEach(() => {
    ctx = buildTestContext();
  });

  it('aborts production startup when JWT secrets, DB URI, or SMTP are missing or weak', () => {
    expect(() =>
      loadConfig({
        NODE_ENV: 'production',
        JWT_ACCESS_SECRET: 'too-short',
        JWT_REFRESH_SECRET: 'also-short',
      }),
    ).toThrow(/Production startup aborted/);
  });

  it('returns security headers and omits X-Powered-By', async () => {
    const res = await request(ctx.app).get('/api/health');
    expect(res.status).toBe(200);
    expect(res.headers['x-powered-by']).toBeUndefined();
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['content-security-policy']).toContain("default-src 'self'");
    expect(res.headers['permissions-policy']).toBeDefined();
    expect(res.headers['referrer-policy']).toBe('strict-origin-when-cross-origin');
  });

  it('rejects unauthenticated access to protected routes with 401', async () => {
    const res = await request(ctx.app).get('/api/slots');
    expect(res.status).toBe(401);
    const bookings = await request(ctx.app).get('/api/bookings/mine');
    expect(bookings.status).toBe(401);
    const admin = await request(ctx.app).get('/api/admin/stats');
    expect(admin.status).toBe(401);
  });

  it('blocks setting role to admin during public registration', async () => {
    const res = await request(ctx.app)
      .post('/api/auth/register')
      .set('X-Requested-With', 'PeerPrep')
      .send({ name: 'Hacker', email: 'hacker@example.edu', password: STRONG_PASS, role: 'admin' });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('VALIDATION_ERROR');
  });

  it('never leaks passwordHash or refreshTokenHashes in API responses', async () => {
    const reg = await registerUser(ctx.app, 'alice@example.edu', 'student', 'Alice');
    expect(reg.res.status).toBe(201);
    expect(reg.user.passwordHash).toBeUndefined();
    expect(reg.user.refreshTokenHashes).toBeUndefined();

    const me = await request(ctx.app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${reg.token}`);
    expect(me.status).toBe(200);
    expect(me.body.user.passwordHash).toBeUndefined();
    expect(me.body.user.refreshTokenHashes).toBeUndefined();
  });

  it('blocks NoSQL operator injection payloads and unexpected fields', async () => {
    const nosqlLogin = await request(ctx.app)
      .post('/api/auth/login')
      .set('X-Requested-With', 'PeerPrep')
      .send({ email: { $gt: '' }, password: { $gt: '' } });
    expect(nosqlLogin.status).toBe(400);
    expect(nosqlLogin.body.code).toBe('INVALID_INPUT_KEYS');

    const nosqlQuery = await request(ctx.app)
      .get('/api/slots')
      .query({ 'topic[$ne]': 'DSA' });
    expect(nosqlQuery.status).toBe(400);

    const massAssign = await request(ctx.app)
      .post('/api/auth/register')
      .set('X-Requested-With', 'PeerPrep')
      .send({
        name: 'Bob',
        email: 'bob@example.edu',
        password: STRONG_PASS,
        role: 'student',
        isActive: false,
        tokenVersion: 99,
      });
    expect(massAssign.status).toBe(400);
  });

  it('enforces RBAC (student blocked from interviewer & admin routes with 403)', async () => {
    const student = await registerUser(ctx.app, 'stu@example.edu', 'student');
    const createSlot = await request(ctx.app)
      .post('/api/slots')
      .set('Authorization', `Bearer ${student.token}`)
      .set('X-Requested-With', 'PeerPrep')
      .send({
        title: 'Unauthorized Slot',
        startTime: new Date(Date.now() + 86400_000).toISOString(),
        durationMinutes: 45,
        topic: 'DSA',
      });
    expect(createSlot.status).toBe(403);

    const adminStats = await request(ctx.app)
      .get('/api/admin/stats')
      .set('Authorization', `Bearer ${student.token}`);
    expect(adminStats.status).toBe(403);
  });

  it('prevents double booking under 20 concurrent booking requests for the same slot', async () => {
    const interviewer = await registerUser(ctx.app, 'int@example.edu', 'interviewer', 'Mentor');
    const slotRes = await request(ctx.app)
      .post('/api/slots')
      .set('Authorization', `Bearer ${interviewer.token}`)
      .set('X-Requested-With', 'PeerPrep')
      .send({
        title: 'High Demand DSA Slot',
        startTime: new Date(Date.now() + 2 * 86400_000).toISOString(),
        durationMinutes: 60,
        topic: 'DSA',
      });
    expect(slotRes.status).toBe(201);
    const slotId = slotRes.body.slot.id;

    const students = await Promise.all(
      Array.from({ length: 20 }, (_, i) =>
        registerUser(ctx.app, `racer${i}@example.edu`, 'student', `Racer ${i}`),
      ),
    );

    const results = await Promise.all(
      students.map((s) =>
        request(ctx.app)
          .post('/api/bookings')
          .set('Authorization', `Bearer ${s.token}`)
          .set('X-Requested-With', 'PeerPrep')
          .send({ slotId }),
      ),
    );

    const successes = results.filter((r) => r.status === 201);
    const conflicts = results.filter((r) => r.status === 409);
    expect(successes).toHaveLength(1);
    expect(conflicts).toHaveLength(19);
  }, 25_000);

  it('prevents overlapping slots for an interviewer and overlapping bookings for a student', async () => {
    const int1 = await registerUser(ctx.app, 'int1@example.edu', 'interviewer');
    const int2 = await registerUser(ctx.app, 'int2@example.edu', 'interviewer');
    const student = await registerUser(ctx.app, 'stud@example.edu', 'student');

    const baseTime = Date.now() + 3 * 86400_000;
    const slotA = await request(ctx.app)
      .post('/api/slots')
      .set('Authorization', `Bearer ${int1.token}`)
      .set('X-Requested-With', 'PeerPrep')
      .send({
        title: 'Slot A',
        startTime: new Date(baseTime).toISOString(),
        durationMinutes: 60,
        topic: 'DSA',
      });
    expect(slotA.status).toBe(201);

    // Same interviewer overlapping slot rejected
    const overlapSlot = await request(ctx.app)
      .post('/api/slots')
      .set('Authorization', `Bearer ${int1.token}`)
      .set('X-Requested-With', 'PeerPrep')
      .send({
        title: 'Overlap Slot',
        startTime: new Date(baseTime + 30 * 60_000).toISOString(),
        durationMinutes: 45,
        topic: 'System Design',
      });
    expect(overlapSlot.status).toBe(409);

    // Different interviewer overlapping slot allowed
    const slotB = await request(ctx.app)
      .post('/api/slots')
      .set('Authorization', `Bearer ${int2.token}`)
      .set('X-Requested-With', 'PeerPrep')
      .send({
        title: 'Slot B',
        startTime: new Date(baseTime + 30 * 60_000).toISOString(),
        durationMinutes: 45,
        topic: 'Frontend',
      });
    expect(slotB.status).toBe(201);

    const b1 = await request(ctx.app)
      .post('/api/bookings')
      .set('Authorization', `Bearer ${student.token}`)
      .set('X-Requested-With', 'PeerPrep')
      .send({ slotId: slotA.body.slot.id });
    expect(b1.status).toBe(201);

    // Same student booking overlapping Slot B rejected
    const b2 = await request(ctx.app)
      .post('/api/bookings')
      .set('Authorization', `Bearer ${student.token}`)
      .set('X-Requested-With', 'PeerPrep')
      .send({ slotId: slotB.body.slot.id });
    expect(b2.status).toBe(409);
    expect(b2.body.code).toBe('STUDENT_OVERLAP');
  });

  it('enforces the full booking state machine, IDOR 404 isolation, feedback rules, and progress aggregation', async () => {
    const interviewer = await registerUser(ctx.app, 'owner@example.edu', 'interviewer', 'Lead');
    const studentA = await registerUser(ctx.app, 'stua@example.edu', 'student', 'Student A');
    const studentB = await registerUser(ctx.app, 'stub@example.edu', 'student', 'Student B');

    const slotRes = await request(ctx.app)
      .post('/api/slots')
      .set('Authorization', `Bearer ${interviewer.token}`)
      .set('X-Requested-With', 'PeerPrep')
      .send({
        title: 'Systems Round',
        startTime: new Date(Date.now() + 4 * 86400_000).toISOString(),
        durationMinutes: 45,
        topic: 'System Design',
      });

    const bookRes = await request(ctx.app)
      .post('/api/bookings')
      .set('Authorization', `Bearer ${studentA.token}`)
      .set('X-Requested-With', 'PeerPrep')
      .send({ slotId: slotRes.body.slot.id });
    const bookingId = bookRes.body.booking.id;

    // IDOR: Student B receives 404 (never 403) reading or cancelling Student A's booking
    const idorGet = await request(ctx.app)
      .get(`/api/bookings/${bookingId}`)
      .set('Authorization', `Bearer ${studentB.token}`);
    expect(idorGet.status).toBe(404);

    const idorCancel = await request(ctx.app)
      .patch(`/api/bookings/${bookingId}/cancel`)
      .set('Authorization', `Bearer ${studentB.token}`)
      .set('X-Requested-With', 'PeerPrep');
    expect(idorCancel.status).toBe(404);

    // Invalid: Pending -> Completed rejected
    const skipConfirm = await request(ctx.app)
      .patch(`/api/bookings/${bookingId}/complete`)
      .set('Authorization', `Bearer ${interviewer.token}`)
      .set('X-Requested-With', 'PeerPrep');
    expect(skipConfirm.status).toBe(409);

    // Feedback before Completed rejected
    const earlyFeedback = await request(ctx.app)
      .post(`/api/bookings/${bookingId}/feedback`)
      .set('Authorization', `Bearer ${interviewer.token}`)
      .set('X-Requested-With', 'PeerPrep')
      .send({
        scores: { dsa: 8, communication: 8, projectKnowledge: 8 },
        strengths: 'Strong problem structuring and trade-off discussion.',
        improvements: 'Consider edge cases and latency budgets sooner.',
      });
    expect(earlyFeedback.status).toBe(409);

    // Valid: Pending -> Confirmed -> Completed
    const confirm = await request(ctx.app)
      .patch(`/api/bookings/${bookingId}/confirm`)
      .set('Authorization', `Bearer ${interviewer.token}`)
      .set('X-Requested-With', 'PeerPrep');
    expect(confirm.status).toBe(200);
    expect(confirm.body.booking.status).toBe('Confirmed');

    const complete = await request(ctx.app)
      .patch(`/api/bookings/${bookingId}/complete`)
      .set('Authorization', `Bearer ${interviewer.token}`)
      .set('X-Requested-With', 'PeerPrep');
    expect(complete.status).toBe(200);
    expect(complete.body.booking.status).toBe('Completed');

    // Invalid: Completed -> Cancelled rejected
    const cancelCompleted = await request(ctx.app)
      .patch(`/api/bookings/${bookingId}/cancel`)
      .set('Authorization', `Bearer ${studentA.token}`)
      .set('X-Requested-With', 'PeerPrep');
    expect(cancelCompleted.status).toBe(409);

    // Valid: Feedback submitted once
    const fb = await request(ctx.app)
      .post(`/api/bookings/${bookingId}/feedback`)
      .set('Authorization', `Bearer ${interviewer.token}`)
      .set('X-Requested-With', 'PeerPrep')
      .send({
        scores: { dsa: 9, communication: 8, projectKnowledge: 7 },
        strengths: 'Clear architectural thinking and calm explanation.',
        improvements: 'Add quantitative throughput estimates earlier.',
      });
    expect(fb.status).toBe(201);
    expect(fb.body.feedback.overallScore).toBe(8);

    // Duplicate feedback rejected
    const dupFb = await request(ctx.app)
      .post(`/api/bookings/${bookingId}/feedback`)
      .set('Authorization', `Bearer ${interviewer.token}`)
      .set('X-Requested-With', 'PeerPrep')
      .send({
        scores: { dsa: 9, communication: 8, projectKnowledge: 7 },
        strengths: 'Duplicate feedback submission test content.',
        improvements: 'Duplicate feedback improvement test content.',
      });
    expect(dupFb.status).toBe(409);

    // IDOR: Student B cannot read Student A's feedback (404)
    const idorFb = await request(ctx.app)
      .get(`/api/bookings/${bookingId}/feedback`)
      .set('Authorization', `Bearer ${studentB.token}`);
    expect(idorFb.status).toBe(404);

    // Progress aggregation reflects completed feedback
    const progress = await request(ctx.app)
      .get('/api/progress/me')
      .set('Authorization', `Bearer ${studentA.token}`);
    expect(progress.status).toBe(200);
    expect(progress.body.progress.feedbackCount).toBe(1);
    expect(progress.body.progress.averages.overall).toBe(8);
  });

  it('sends interview reminders idempotently without duplicating emails', async () => {
    const interviewer = await ctx.store.createUser({
      name: 'Mentor R',
      email: 'mentor-r@example.edu',
      role: 'interviewer',
    });
    const student = await ctx.store.createUser({
      name: 'Student R',
      email: 'student-r@example.edu',
      role: 'student',
    });
    const slot = ctx.store.createSlot({
      interviewerId: interviewer.id,
      title: 'Upcoming 45m Session',
      startTime: new Date(Date.now() + 30 * 60_000).toISOString(),
      durationMinutes: 45,
      topic: 'DSA',
      meetingLink: null,
    });
    await ctx.store.createBookingAtomic({
      slotId: slot.id,
      studentId: student.id,
      notes: '',
      forcedStatus: 'Confirmed',
    });

    const firstRun = await runReminderSweep({
      store: ctx.store,
      emailService: ctx.emailService,
      logger: ctx.logger,
    });
    expect(firstRun.sent1h).toBe(1);

    const secondRun = await runReminderSweep({
      store: ctx.store,
      emailService: ctx.emailService,
      logger: ctx.logger,
    });
    expect(secondRun.sent1h).toBe(0);
    expect(secondRun.sent24h).toBe(0);
  });

  it('blocks deactivated users from logging in or using existing tokens', async () => {
    const adminSetup = await request(ctx.app)
      .post('/api/auth/setup-admin')
      .set('X-Requested-With', 'PeerPrep')
      .send({ name: 'Admin', email: 'admin@example.edu', password: STRONG_PASS });
    expect(adminSetup.status).toBe(201);
    const adminToken = adminSetup.body.accessToken as string;

    const student = await registerUser(ctx.app, 'deact@example.edu', 'student');

    const deactivate = await request(ctx.app)
      .patch(`/api/admin/users/${student.user.id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .set('X-Requested-With', 'PeerPrep')
      .send({ isActive: false });
    expect(deactivate.status).toBe(200);

    const me = await request(ctx.app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${student.token}`);
    expect(me.status).toBe(401);

    const login = await request(ctx.app)
      .post('/api/auth/login')
      .set('X-Requested-With', 'PeerPrep')
      .send({ email: 'deact@example.edu', password: STRONG_PASS });
    expect(login.status).toBe(403);
  });

  it('returns 429 with Retry-After when rate limit is exceeded and omits stack traces on error', async () => {
    const limited = buildTestContext({ auth: 2 });
    await request(limited.app)
      .post('/api/auth/login')
      .set('X-Requested-With', 'PeerPrep')
      .send({ email: 'nobody@example.edu', password: 'wrongpassword' });
    await request(limited.app)
      .post('/api/auth/login')
      .set('X-Requested-With', 'PeerPrep')
      .send({ email: 'nobody@example.edu', password: 'wrongpassword' });
    const third = await request(limited.app)
      .post('/api/auth/login')
      .set('X-Requested-With', 'PeerPrep')
      .send({ email: 'nobody@example.edu', password: 'wrongpassword' });

    expect(third.status).toBe(429);
    expect(third.headers['retry-after']).toBeDefined();

    const badJson = await request(ctx.app)
      .post('/api/auth/login')
      .set('Content-Type', 'application/json')
      .set('X-Requested-With', 'PeerPrep')
      .send('{broken');
    expect(badJson.status).toBe(400);
    expect(badJson.body.stack).toBeUndefined();
  });

  it('rejects unauthenticated Socket.io connections', async () => {
    const server = http.createServer(ctx.app);
    const sockets = attachSocketServer(server, ctx.config, ctx.store, ctx.logger);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as { port: number }).port;

    const connectError = await new Promise<Error | null>((resolve) => {
      const client = createClient(`http://127.0.0.1:${port}`, {
        transports: ['websocket'],
        reconnection: false,
      });
      client.on('connect', () => {
        client.disconnect();
        resolve(null);
      });
      client.on('connect_error', (err) => {
        client.disconnect();
        resolve(err);
      });
    });

    await sockets.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));

    expect(connectError).not.toBeNull();
    expect(connectError?.message).toMatch(/Authentication required/i);
  });
});
