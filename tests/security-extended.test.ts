import { describe, expect, it } from 'vitest';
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

const STRONG_PASS = 'Sup3r!SecurePass99';

function buildCtx(rateLimitMax?: { global?: number; auth?: number; booking?: number; feedback?: number }) {
  const config = loadConfig({
    NODE_ENV: 'test',
    PORT: '3000',
    APP_URL: 'MY_APP_URL',
  });
  const logger = createLogger('test');
  const store = new PeerPrepStore();
  const emailService = new EmailService(config, logger);
  const app = createApiApp({ config, store, emailService, logger, rateLimitMax });
  return { config, logger, store, emailService, app };
}

async function register(
  app: ReturnType<typeof createApiApp>,
  email: string,
  role: 'student' | 'interviewer',
  name = 'Test User',
) {
  const res = await request(app)
    .post('/api/auth/register')
    .set('X-Requested-With', 'PeerPrep')
    .send({ name, email, password: STRONG_PASS, role });
  const rawSetCookie = res.headers['set-cookie'] as string | string[] | undefined;
  return {
    res,
    cookies: Array.isArray(rawSetCookie) ? rawSetCookie : rawSetCookie ? [rawSetCookie] : undefined,
    user: res.body.user,
    token: res.body.accessToken as string,
  };
}

describe('Extended Security & Edge-Case Suite', () => {
  it('rotates refresh tokens and revokes all sessions on reuse detection', async () => {
    const ctx = buildCtx();
    const reg = await register(ctx.app, 'rotate@example.edu', 'student');
    const oldCookies = reg.cookies ?? [];

    const firstRefresh = await request(ctx.app)
      .post('/api/auth/refresh')
      .set('Cookie', oldCookies)
      .set('X-Requested-With', 'PeerPrep');
    expect(firstRefresh.status).toBe(200);
    const newToken = firstRefresh.body.accessToken as string;
    expect(typeof newToken).toBe('string');

    // Replaying the old rotated refresh cookie must fail AND revoke the user's active sessions
    const replay = await request(ctx.app)
      .post('/api/auth/refresh')
      .set('Cookie', oldCookies)
      .set('X-Requested-With', 'PeerPrep');
    expect(replay.status).toBe(401);
    expect(replay.body.code).toBe('REFRESH_INVALID');

    const meAfterReuse = await request(ctx.app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${newToken}`);
    expect(meAfterReuse.status).toBe(401);
  });

  it('locks account temporarily after 5 consecutive failed logins', async () => {
    const ctx = buildCtx({ auth: 20 });
    await register(ctx.app, 'lockme@example.edu', 'student');

    for (let i = 0; i < 5; i++) {
      const fail = await request(ctx.app)
        .post('/api/auth/login')
        .set('X-Requested-With', 'PeerPrep')
        .send({ email: 'lockme@example.edu', password: 'WrongPassword123!' });
      expect(fail.status).toBe(401);
    }

    const locked = await request(ctx.app)
      .post('/api/auth/login')
      .set('X-Requested-With', 'PeerPrep')
      .send({ email: 'lockme@example.edu', password: STRONG_PASS });
    expect(locked.status).toBe(423);
    expect(locked.body.code).toBe('ACCOUNT_LOCKED');
  });

  it('rejects cross-origin CSRF mutations and missing X-Requested-With header on cookie requests', async () => {
    const ctx = buildCtx();
    const reg = await register(ctx.app, 'csrf@example.edu', 'student');
    const cookies = reg.cookies ?? [];

    const badOrigin = await request(ctx.app)
      .post('/api/auth/logout')
      .set('Origin', 'https://evil.attacker.example')
      .set('Cookie', cookies);
    expect(badOrigin.status).toBe(403);
    expect(badOrigin.body.code).toBe('CSRF_ORIGIN_MISMATCH');

    const missingHeader = await request(ctx.app)
      .post('/api/auth/logout')
      .set('Cookie', cookies);
    expect(missingHeader.status).toBe(403);
    expect(missingHeader.body.code).toBe('CSRF_HEADER_REQUIRED');
  });

  it('hides private meeting links on public /slots and blocks unsafe javascript:/data: URLs', async () => {
    const ctx = buildCtx();
    const mentor = await register(ctx.app, 'linkmentor@example.edu', 'interviewer');
    const student = await register(ctx.app, 'linkstu@example.edu', 'student');

    const xssLink = await request(ctx.app)
      .post('/api/slots')
      .set('Authorization', `Bearer ${mentor.token}`)
      .set('X-Requested-With', 'PeerPrep')
      .send({
        title: 'Bad Link Slot',
        startTime: new Date(Date.now() + 86400_000).toISOString(),
        durationMinutes: 45,
        topic: 'DSA',
        meetingLink: 'javascript:alert(1)',
      });
    expect(xssLink.status).toBe(400);

    const dataLink = await request(ctx.app)
      .post('/api/slots')
      .set('Authorization', `Bearer ${mentor.token}`)
      .set('X-Requested-With', 'PeerPrep')
      .send({
        title: 'Data Link Slot',
        startTime: new Date(Date.now() + 86400_000).toISOString(),
        durationMinutes: 45,
        topic: 'DSA',
        meetingLink: 'data:text/html,<script>alert(1)</script>',
      });
    expect(dataLink.status).toBe(400);

    const goodSlot = await request(ctx.app)
      .post('/api/slots')
      .set('Authorization', `Bearer ${mentor.token}`)
      .set('X-Requested-With', 'PeerPrep')
      .send({
        title: 'Safe Link Slot',
        startTime: new Date(Date.now() + 86400_000).toISOString(),
        durationMinutes: 45,
        topic: 'DSA',
        meetingLink: 'https://meet.jit.si/peerprep-safe',
      });
    expect(goodSlot.status).toBe(201);

    // Public slot browse must not expose meetingLink before booking is confirmed
    const publicSlots = await request(ctx.app)
      .get('/api/slots')
      .set('Authorization', `Bearer ${student.token}`);
    expect(publicSlots.status).toBe(200);
    expect(publicSlots.body.slots[0].meetingLink).toBeNull();

    // Owner still sees their link on /slots/mine
    const mineSlots = await request(ctx.app)
      .get('/api/slots/mine')
      .set('Authorization', `Bearer ${mentor.token}`);
    expect(mineSlots.body.slots[0].meetingLink).toBe('https://meet.jit.si/peerprep-safe');
  });

  it('supports slot editing/deletion rules, IDOR 404, and releases slot on cancellation', async () => {
    const ctx = buildCtx();
    const mentorA = await register(ctx.app, 'ma@example.edu', 'interviewer');
    const mentorB = await register(ctx.app, 'mb@example.edu', 'interviewer');
    const stu1 = await register(ctx.app, 's1@example.edu', 'student');
    const stu2 = await register(ctx.app, 's2@example.edu', 'student');

    const created = await request(ctx.app)
      .post('/api/slots')
      .set('Authorization', `Bearer ${mentorA.token}`)
      .set('X-Requested-With', 'PeerPrep')
      .send({
        title: 'Editable Slot',
        startTime: new Date(Date.now() + 2 * 86400_000).toISOString(),
        durationMinutes: 45,
        topic: 'Frontend',
      });
    const slotId = created.body.slot.id as string;

    // Foreign mentor gets 404 (not 403)
    const idorEdit = await request(ctx.app)
      .put(`/api/slots/${slotId}`)
      .set('Authorization', `Bearer ${mentorB.token}`)
      .set('X-Requested-With', 'PeerPrep')
      .send({ title: 'Hijacked Title' });
    expect(idorEdit.status).toBe(404);

    // Owner updates unbooked slot
    const edit = await request(ctx.app)
      .put(`/api/slots/${slotId}`)
      .set('Authorization', `Bearer ${mentorA.token}`)
      .set('X-Requested-With', 'PeerPrep')
      .send({ title: 'Updated Title', durationMinutes: 60 });
    expect(edit.status).toBe(200);
    expect(edit.body.slot.title).toBe('Updated Title');

    // Student 1 books, then owner cannot edit or delete booked slot
    const b1 = await request(ctx.app)
      .post('/api/bookings')
      .set('Authorization', `Bearer ${stu1.token}`)
      .set('X-Requested-With', 'PeerPrep')
      .send({ slotId });
    expect(b1.status).toBe(201);

    const editBooked = await request(ctx.app)
      .put(`/api/slots/${slotId}`)
      .set('Authorization', `Bearer ${mentorA.token}`)
      .set('X-Requested-With', 'PeerPrep')
      .send({ title: 'Blocked Edit' });
    expect(editBooked.status).toBe(409);

    const delBooked = await request(ctx.app)
      .delete(`/api/slots/${slotId}`)
      .set('Authorization', `Bearer ${mentorA.token}`)
      .set('X-Requested-With', 'PeerPrep');
    expect(delBooked.status).toBe(409);

    // Cancel releases slot so Student 2 can book it immediately
    const cancel = await request(ctx.app)
      .patch(`/api/bookings/${b1.body.booking.id}/cancel`)
      .set('Authorization', `Bearer ${stu1.token}`)
      .set('X-Requested-With', 'PeerPrep')
      .send({ reason: 'Exam conflict' });
    expect(cancel.status).toBe(200);

    const b2 = await request(ctx.app)
      .post('/api/bookings')
      .set('Authorization', `Bearer ${stu2.token}`)
      .set('X-Requested-With', 'PeerPrep')
      .send({ slotId });
    expect(b2.status).toBe(201);
  });

  it('rejects oversized JSON bodies, invalid ObjectId params, and locks setup-admin after first claim', async () => {
    const ctx = buildCtx();
    const admin1 = await request(ctx.app)
      .post('/api/auth/setup-admin')
      .set('X-Requested-With', 'PeerPrep')
      .send({ name: 'First Admin', email: 'a1@example.edu', password: STRONG_PASS });
    expect(admin1.status).toBe(201);

    const admin2 = await request(ctx.app)
      .post('/api/auth/setup-admin')
      .set('X-Requested-With', 'PeerPrep')
      .send({ name: 'Second Admin', email: 'a2@example.edu', password: STRONG_PASS });
    expect(admin2.status).toBe(409);

    // Admin cannot deactivate self
    const selfDeact = await request(ctx.app)
      .patch(`/api/admin/users/${admin1.body.user.id}`)
      .set('Authorization', `Bearer ${admin1.body.accessToken}`)
      .set('X-Requested-With', 'PeerPrep')
      .send({ isActive: false });
    expect(selfDeact.status).toBe(409);

    // Invalid ObjectId returns 400
    const stu = await register(ctx.app, 'badid@example.edu', 'student');
    const badId = await request(ctx.app)
      .get('/api/bookings/not-a-valid-object-id')
      .set('Authorization', `Bearer ${stu.token}`);
    expect(badId.status).toBe(400);

    // Oversized payload returns 413
    const huge = await request(ctx.app)
      .post('/api/auth/login')
      .set('X-Requested-With', 'PeerPrep')
      .send({ email: 'a@b.com', password: 'x'.repeat(80_000) });
    expect(huge.status).toBe(413);
  });

  it('delivers real-time Socket.io notifications strictly to the target user room', async () => {
    const ctx = buildCtx();
    let emit: ((userId: string, notif: import('../shared/types.ts').NotificationDTO) => void) | undefined;
    const app = createApiApp({
      config: ctx.config,
      store: ctx.store,
      emailService: ctx.emailService,
      logger: ctx.logger,
      emitNotification: (uid, n) => emit?.(uid, n),
    });
    const server = http.createServer(app);
    const sockets = attachSocketServer(server, ctx.config, ctx.store, ctx.logger);
    emit = sockets.emitNotification;

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as { port: number }).port;

    const mentor = await register(app, 'sockmentor@example.edu', 'interviewer');
    const stuA = await register(app, 'socka@example.edu', 'student');
    const stuB = await register(app, 'sockb@example.edu', 'student');

    const receivedMentor: string[] = [];
    const receivedB: string[] = [];

    const clientMentor = createClient(`http://127.0.0.1:${port}`, {
      transports: ['websocket'],
      auth: { token: mentor.token },
    });
    const clientB = createClient(`http://127.0.0.1:${port}`, {
      transports: ['websocket'],
      auth: { token: stuB.token },
    });

    await Promise.all([
      new Promise<void>((resolve) => clientMentor.on('connect', () => resolve())),
      new Promise<void>((resolve) => clientB.on('connect', () => resolve())),
    ]);

    clientMentor.on('notification:new', (n: { title: string }) => receivedMentor.push(n.title));
    clientB.on('notification:new', (n: { title: string }) => receivedB.push(n.title));

    const slot = await request(app)
      .post('/api/slots')
      .set('Authorization', `Bearer ${mentor.token}`)
      .set('X-Requested-With', 'PeerPrep')
      .send({
        title: 'Realtime Slot',
        startTime: new Date(Date.now() + 86400_000).toISOString(),
        durationMinutes: 45,
        topic: 'DSA',
      });

    await request(app)
      .post('/api/bookings')
      .set('Authorization', `Bearer ${stuA.token}`)
      .set('X-Requested-With', 'PeerPrep')
      .send({ slotId: slot.body.slot.id });

    await new Promise((r) => setTimeout(r, 120));

    clientMentor.disconnect();
    clientB.disconnect();
    await sockets.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));

    expect(receivedMentor.length).toBeGreaterThanOrEqual(1);
    expect(receivedB).toHaveLength(0);
  });

  it('skips reminder sweeps when cron lock is already held and caps email spam per recipient', async () => {
    const ctx = buildCtx();
    ctx.store.acquireCronLock('interview-reminders', 'other-worker', 60_000);
    const skipped = await runReminderSweep({
      store: ctx.store,
      emailService: ctx.emailService,
      logger: ctx.logger,
    });
    expect(skipped.skippedLocked).toBe(true);

    // Email rate cap: 12 allowed, 13th blocked
    let sent = 0;
    for (let i = 0; i < 15; i++) {
      const ok = await ctx.emailService.send({
        to: 'spamtarget@example.edu',
        subject: `Msg ${i}`,
        text: 'hello',
        kind: 'confirm',
      });
      if (ok) sent += 1;
    }
    expect(sent).toBe(12);
  });

  it('hides slots from deactivated interviewers and sets no-store Cache-Control on /api responses', async () => {
    const ctx = buildCtx();
    const admin = await request(ctx.app)
      .post('/api/auth/setup-admin')
      .set('X-Requested-With', 'PeerPrep')
      .send({ name: 'Admin', email: 'adm@example.edu', password: STRONG_PASS });
    const mentor = await register(ctx.app, 'gone@example.edu', 'interviewer');
    const student = await register(ctx.app, 'viewer@example.edu', 'student');

    const slot = await request(ctx.app)
      .post('/api/slots')
      .set('Authorization', `Bearer ${mentor.token}`)
      .set('X-Requested-With', 'PeerPrep')
      .send({
        title: 'Soon Hidden',
        startTime: new Date(Date.now() + 86400_000).toISOString(),
        durationMinutes: 45,
        topic: 'HR',
      });

    await request(ctx.app)
      .patch(`/api/admin/users/${mentor.user.id}`)
      .set('Authorization', `Bearer ${admin.body.accessToken}`)
      .set('X-Requested-With', 'PeerPrep')
      .send({ isActive: false });

    const list = await request(ctx.app)
      .get('/api/slots')
      .set('Authorization', `Bearer ${student.token}`);
    expect(list.headers['cache-control']).toContain('no-store');
    expect(list.body.slots).toHaveLength(0);

    const attemptBook = await request(ctx.app)
      .post('/api/bookings')
      .set('Authorization', `Bearer ${student.token}`)
      .set('X-Requested-With', 'PeerPrep')
      .send({ slotId: slot.body.slot.id });
    expect(attemptBook.status).toBe(409);
  });

  it('prevents concurrent setup-admin claims so only one admin can ever be created', async () => {
    const ctx = buildCtx();
    const [r1, r2] = await Promise.all([
      request(ctx.app)
        .post('/api/auth/setup-admin')
        .set('X-Requested-With', 'PeerPrep')
        .send({ name: 'Admin One', email: 'race1@example.edu', password: STRONG_PASS }),
      request(ctx.app)
        .post('/api/auth/setup-admin')
        .set('X-Requested-With', 'PeerPrep')
        .send({ name: 'Admin Two', email: 'race2@example.edu', password: STRONG_PASS }),
    ]);

    const statuses = [r1.status, r2.status].sort((a, b) => a - b);
    expect(statuses).toEqual([201, 409]);
  });

  it('serializes concurrent confirm vs confirm and confirm vs cancel cleanly', async () => {
    const ctx = buildCtx();
    const mentor = await register(ctx.app, 'race-mentor@example.edu', 'interviewer');
    const student = await register(ctx.app, 'race-student@example.edu', 'student');

    const slot1 = await request(ctx.app)
      .post('/api/slots')
      .set('Authorization', `Bearer ${mentor.token}`)
      .set('X-Requested-With', 'PeerPrep')
      .send({
        title: 'Double Confirm Race Slot',
        startTime: new Date(Date.now() + 2 * 86400_000).toISOString(),
        durationMinutes: 45,
        topic: 'System Design',
      });
    const b1 = await request(ctx.app)
      .post('/api/bookings')
      .set('Authorization', `Bearer ${student.token}`)
      .set('X-Requested-With', 'PeerPrep')
      .send({ slotId: slot1.body.slot.id });
    const b1Id = b1.body.booking.id as string;

    // Two concurrent confirms on the same Pending booking must yield exactly one 200 and one 409
    const [c1, c2] = await Promise.all([
      request(ctx.app)
        .patch(`/api/bookings/${b1Id}/confirm`)
        .set('Authorization', `Bearer ${mentor.token}`)
        .set('X-Requested-With', 'PeerPrep')
        .send({}),
      request(ctx.app)
        .patch(`/api/bookings/${b1Id}/confirm`)
        .set('Authorization', `Bearer ${mentor.token}`)
        .set('X-Requested-With', 'PeerPrep')
        .send({}),
    ]);
    expect([c1.status, c2.status].sort((a, b) => a - b)).toEqual([200, 409]);

    const slot2 = await request(ctx.app)
      .post('/api/slots')
      .set('Authorization', `Bearer ${mentor.token}`)
      .set('X-Requested-With', 'PeerPrep')
      .send({
        title: 'Confirm vs Cancel Race Slot',
        startTime: new Date(Date.now() + 3 * 86400_000).toISOString(),
        durationMinutes: 45,
        topic: 'DSA',
      });
    const b2 = await request(ctx.app)
      .post('/api/bookings')
      .set('Authorization', `Bearer ${student.token}`)
      .set('X-Requested-With', 'PeerPrep')
      .send({ slotId: slot2.body.slot.id });
    const b2Id = b2.body.booking.id as string;

    // Confirm vs cancel: either cancel wins first ([200, 409], Pending->Cancelled)
    // or confirm completes first and cancel validly cancels Confirmed ([200, 200], Pending->Confirmed->Cancelled).
    // Cancelled->Confirmed must NEVER occur.
    const [confirmRes, cancelRes] = await Promise.all([
      request(ctx.app)
        .patch(`/api/bookings/${b2Id}/confirm`)
        .set('Authorization', `Bearer ${mentor.token}`)
        .set('X-Requested-With', 'PeerPrep')
        .send({}),
      request(ctx.app)
        .patch(`/api/bookings/${b2Id}/cancel`)
        .set('Authorization', `Bearer ${student.token}`)
        .set('X-Requested-With', 'PeerPrep')
        .send({ reason: 'Concurrent cancel' }),
    ]);

    const finalBooking = ctx.store.getRawBooking(b2Id);
    const historyStatuses = finalBooking?.statusHistory.map((h) => h.status);
    expect(finalBooking?.status).toBe('Cancelled');
    if (confirmRes.status === 409) {
      expect(cancelRes.status).toBe(200);
      expect(historyStatuses).toEqual(['Pending', 'Cancelled']);
    } else {
      expect(confirmRes.status).toBe(200);
      expect(cancelRes.status).toBe(200);
      expect(historyStatuses).toEqual(['Pending', 'Confirmed', 'Cancelled']);
    }
  });

  it('rejects editing a slot into the past and booking an expired past slot', async () => {
    const ctx = buildCtx();
    const mentor = await register(ctx.app, 'past-mentor@example.edu', 'interviewer');
    const student = await register(ctx.app, 'past-student@example.edu', 'student');

    const futureSlot = await request(ctx.app)
      .post('/api/slots')
      .set('Authorization', `Bearer ${mentor.token}`)
      .set('X-Requested-With', 'PeerPrep')
      .send({
        title: 'Future Slot',
        startTime: new Date(Date.now() + 2 * 86400_000).toISOString(),
        durationMinutes: 45,
        topic: 'DSA',
      });

    const editPast = await request(ctx.app)
      .put(`/api/slots/${futureSlot.body.slot.id}`)
      .set('Authorization', `Bearer ${mentor.token}`)
      .set('X-Requested-With', 'PeerPrep')
      .send({ startTime: new Date(Date.now() - 3600_000).toISOString() });
    expect(editPast.status).toBe(400);

    const pastSlot = ctx.store.createSlot({
      interviewerId: mentor.user.id,
      title: 'Expired Slot',
      startTime: new Date(Date.now() - 2 * 3600_000).toISOString(),
      durationMinutes: 45,
      topic: 'DSA',
      meetingLink: null,
      allowPast: true,
    });

    const bookExpired = await request(ctx.app)
      .post('/api/bookings')
      .set('Authorization', `Bearer ${student.token}`)
      .set('X-Requested-With', 'PeerPrep')
      .send({ slotId: pastSlot.id });
    expect(bookExpired.status).toBe(409);
    expect(bookExpired.body.code).toBe('SLOT_EXPIRED');
  });

  it('caps notifications at 100 while preserving accurate unreadCount and supports mark-all-read', async () => {
    const ctx = buildCtx();
    const student = await register(ctx.app, 'notifcap@example.edu', 'student');

    for (let i = 0; i < 105; i++) {
      ctx.store.createNotification({
        userId: student.user.id,
        type: 'booking_created',
        title: `Notice ${i}`,
        message: `Body ${i}`,
      });
    }

    const before = await request(ctx.app)
      .get('/api/notifications')
      .set('Authorization', `Bearer ${student.token}`);
    expect(before.status).toBe(200);
    expect(before.body.notifications).toHaveLength(100);
    expect(before.body.unreadCount).toBe(105);

    const readAll = await request(ctx.app)
      .patch('/api/notifications/read-all')
      .set('Authorization', `Bearer ${student.token}`)
      .set('X-Requested-With', 'PeerPrep');
    expect(readAll.status).toBe(200);

    const after = await request(ctx.app)
      .get('/api/notifications')
      .set('Authorization', `Bearer ${student.token}`);
    expect(after.status).toBe(200);
    expect(after.body.unreadCount).toBe(0);
  });

  it('reports accurate mode on /api/health', async () => {
    const ctx = buildCtx();
    const res = await request(ctx.app).get('/api/health');
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('ok');
    expect(res.body.mode).toBe('preview-atomic-store');
  });
});
