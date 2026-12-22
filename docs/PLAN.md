# PeerPrep — Architecture, API Contract & Threat Model (`docs/PLAN.md`)

## 1. System Architecture

```text
+-------------------------------------------------------------------------+
|                        Browser Client (React + Vite)                    |
|  Tailwind v4 Tokens · Framer Motion · Recharts · TanStack Query         |
|  React Router · Socket.io Client · HttpOnly Cookies + CSRF Origin check |
+------------------------------------+------------------------------------+
                                     | HTTPS / WSS (CORS exact-origin)
                                     v
+-------------------------------------------------------------------------+
|                   Node.js 22 + Express + Socket.io                      |
|  helmet (CSP, HSTS, X-Content-Type-Options, Referrer-Policy)            |
|  express-rate-limit (global + auth/booking/feedback) · pino (redacted)  |
|  Body size limit (64kb) · NoSQL ($ / .) sanitizer · Zod strict schemas  |
|  Auth Middleware (JWT HS256, iss, exp) · RBAC (default-deny) · IDOR 404 |
|  node-cron (idempotent 24h & 1h reminder worker with run lock)          |
+----------------+----------------------------------+---------------------+
                 |                                  |
                 v                                  v
+--------------------------------+   +------------------------------------+
| MongoDB (Mongoose, strictQuery)|   | Mailer (Nodemailer + MailHog /     |
| Internal Docker network only   |   | Ethereal / JSON dev transport)     |
| Least-privilege app user       |   | Rate-capped per action             |
| Unique compound indexes        |   +------------------------------------+
| Atomic findOneAndUpdate lock   |
+--------------------------------+
```

> **Runtime persistence modes:** When `MONGODB_URI` is set (Docker Compose, local MongoDB, Atlas free tier, or `mongodb-memory-server` tests), the backend persists directly to MongoDB via Mongoose schemas (`backend/src/models/*`). In the zero-config AI Studio live preview (where no MongoDB daemon runs locally), `server.ts` mounts the identical service/repository contract over an atomic, concurrency-safe store (`server/store.ts`) enforcing the exact same unique constraints, atomic mutex slot reservation, overlap detection, and aggregation pipelines.

---

## 2. MongoDB Data Model & Indexes

### `users`
| Field | Type | Notes |
|---|---|---|
| `_id` | ObjectId | PK |
| `name` | String | Required, 2–80 chars |
| `email` | String | Required, unique, lowercase, trimmed |
| `passwordHash` | String | `select: false`, bcrypt cost 12 |
| `role` | Enum | `student` \| `interviewer` \| `admin` |
| `bio` | String | Optional, max 400 chars |
| `avatarUrl` | String | Optional, relative `/src/assets/...` or safe `https:` |
| `specialties` | String[] | Optional topics for interviewers |
| `isActive` | Boolean | Default `true`; false blocks login & revokes tokens |
| `failedLoginAttempts` | Number | Default `0` |
| `lockUntil` | Date \| null | Temporary lockout after repeated failures |
| `tokenVersion` | Number | Incremented on logout/password reset/deactivate |
| `refreshTokenHashes` | `{ hash, family, expiresAt, createdAt }[]` | `select: false`, hashed SHA-256 only, supports rotation & reuse detection |
| `createdAt`, `updatedAt` | Date | Timestamps |

Indexes: `{ email: 1 }` unique, `{ role: 1, isActive: 1 }`.

### `slots`
| Field | Type | Notes |
|---|---|---|
| `_id` | ObjectId | PK |
| `interviewerId` | ObjectId | Ref `users`, required |
| `startTime` | Date | UTC, required |
| `endTime` | Date | UTC, derived (`startTime + durationMinutes`) |
| `durationMinutes` | Number | Enum: 30, 45, 60, 90 |
| `topic` | Enum | `DSA` \| `System Design` \| `HR` \| `Frontend` |
| `title` | String | Required, 3–100 chars |
| `meetingLink` | String \| null | Optional `https:` URL only |
| `isBooked` | Boolean | Default `false` (atomically flipped via `findOneAndUpdate`) |
| `activeBookingId` | ObjectId \| null | Points to active booking when `isBooked: true` |

Indexes: `{ interviewerId: 1, startTime: 1, endTime: 1 }`, `{ isBooked: 1, topic: 1, startTime: 1 }`, `{ interviewerId: 1, startTime: -1 }`.

### `bookings`
| Field | Type | Notes |
|---|---|---|
| `_id` | ObjectId | PK |
| `slotId` | ObjectId | Ref `slots`, required |
| `studentId` | ObjectId | Ref `users`, required |
| `interviewerId` | ObjectId | Ref `users`, required (copied from slot) |
| `status` | Enum | `Pending` \| `Confirmed` \| `Completed` \| `Cancelled` |
| `startTime` | Date | UTC (denormalized from slot for fast overlap checks) |
| `endTime` | Date | UTC |
| `topic` | Enum | `DSA` \| `System Design` \| `HR` \| `Frontend` |
| `notes` | String | Optional student goal notes, max 500 chars |
| `cancellationReason` | String \| null | Max 300 chars |
| `remindersSent` | `{ twentyFourHour: Date \| null, oneHour: Date \| null }` | Idempotency tracking |
| `statusHistory` | `{ status, changedBy, at, note? }[]` | Audit trail |
| `createdAt`, `updatedAt` | Date | Timestamps |

Indexes:
- **Critical unique partial index:** `{ slotId: 1 }` UNIQUE with `partialFilterExpression: { status: { $in: ["Pending", "Confirmed", "Completed"] } }` — guarantees at the DB layer that two active bookings can never share a slot, even under race conditions.
- `{ studentId: 1, status: 1, startTime: -1 }`
- `{ interviewerId: 1, status: 1, startTime: -1 }`
- `{ status: 1, startTime: 1 }` (for reminder cron)

### `feedback`
| Field | Type | Notes |
|---|---|---|
| `_id` | ObjectId | PK |
| `bookingId` | ObjectId | Ref `bookings`, UNIQUE (exactly once per booking) |
| `studentId` | ObjectId | Ref `users` |
| `interviewerId` | ObjectId | Ref `users` |
| `topic` | Enum | `DSA` \| `System Design` \| `HR` \| `Frontend` |
| `scores` | `{ dsa: 1..10, communication: 1..10, projectKnowledge: 1..10 }` | Integers |
| `overallScore` | Number | Server-computed average rounded to 1 decimal |
| `strengths` | String | Required, 10–1500 chars |
| `improvements` | String | Required, 10–1500 chars |
| `comments` | String | Optional, max 2000 chars |
| `createdAt` | Date | Timestamp |

Indexes: `{ bookingId: 1 }` UNIQUE, `{ studentId: 1, createdAt: -1 }`.

### `notifications`
| Field | Type | Notes |
|---|---|---|
| `_id` | ObjectId | PK |
| `userId` | ObjectId | Ref `users`, required |
| `type` | Enum | `booking_created` \| `booking_confirmed` \| `booking_cancelled` \| `booking_completed` \| `feedback_received` \| `reminder` |
| `title` | String | Plain text, max 120 chars |
| `message` | String | Plain text, max 500 chars |
| `bookingId` | ObjectId \| null | Deep link reference |
| `read` | Boolean | Default `false` |
| `createdAt` | Date | Timestamp |

Indexes: `{ userId: 1, read: 1, createdAt: -1 }`.

### `reminderLogs` (idempotency & distributed cron lock)
- `{ bookingId: ObjectId, kind: '24h' | '1h', sentAt: Date }` with UNIQUE index `{ bookingId: 1, kind: 1 }`.
- `cronLocks`: `{ name: String (unique), lockedUntil: Date, owner: String }` so restarting or running two instances cannot fire reminders twice.

---

## 3. Booking State Machine

```text
          student creates
                |
                v
           [ Pending ] ---- interviewer confirms ----> [ Confirmed ]
             |     |                                      |     |
   student or|     |interviewer              student or   |     | interviewer
 interviewer |     |cancels                  interviewer  |     | completes
   cancels   |     |                           cancels    |     |
             v     v                                      v     v
          [ Cancelled ] <---------------------------------+  [ Completed ]
                                                                 |
                                                       interviewer submits
                                                        feedback (once)
```

- Valid transitions:
  - `Pending -> Confirmed` (role: `interviewer` owning the slot)
  - `Pending -> Cancelled` (role: `student` owning booking OR `interviewer` owning slot)
  - `Confirmed -> Completed` (role: `interviewer` owning the slot)
  - `Confirmed -> Cancelled` (role: `student` owning booking OR `interviewer` owning slot)
- Every other transition (`Pending -> Completed`, `Completed -> Cancelled`, `Completed -> Confirmed`, `Cancelled -> *`, `Confirmed -> Pending`) is rejected server-side with HTTP `409 Conflict`.
- When a booking moves to `Cancelled`, the associated slot is atomically released (`isBooked: false`, `activeBookingId: null`) so another student can book it.

---

## 4. API Contract (all routes prefixed `/api`)

| Method & Path | Auth / Role | Request Body / Query | Response |
|---|---|---|---|
| `GET /api/health` | Public | — | `200 { status: "ok", mode, timestamp }` |
| `GET /api/auth/bootstrap-status` | Public | — | `200 { adminSetupRequired: boolean }` |
| `POST /api/auth/setup-admin` | Public (one-time) | `{ name, email, password }` | `201 { user, accessToken }` (409 once claimed or env configured) |
| `POST /api/auth/register` | Public | `{ name, email, password, role: "student" \| "interviewer", bio?, specialties? }` | `201 { user }` + httpOnly cookies |
| `POST /api/auth/login` | Public | `{ email, password }` | `200 { user }` + httpOnly cookies |
| `POST /api/auth/logout` | Authenticated | — | `200 { ok: true }` + clears cookies + revokes token family |
| `POST /api/auth/refresh` | Refresh cookie | — | `200 { user }` + rotated cookies (401 on reuse/revoked) |
| `GET /api/auth/me` | Authenticated | — | `200 { user }` |
| `GET /api/slots` | Authenticated | `?date=YYYY-MM-DD&topic=...&interviewerId=...&includeBooked=false` | `200 { slots: SlotDTO[] }` |
| `GET /api/slots/mine` | `interviewer` | — | `200 { slots: SlotDTO[] }` |
| `GET /api/interviewers` | Authenticated | — | `200 { interviewers: PublicUserDTO[] }` |
| `POST /api/slots` | `interviewer` | `{ title, startTime, durationMinutes, topic, meetingLink? }` | `201 { slot }` |
| `PUT /api/slots/:id` | `interviewer` (owner) | `{ title?, startTime?, durationMinutes?, topic?, meetingLink? }` | `200 { slot }` (409 if booked) |
| `DELETE /api/slots/:id` | `interviewer` (owner) | — | `200 { ok: true }` (409 if booked) |
| `POST /api/bookings` | `student` | `{ slotId, notes? }` | `201 { booking }` (409 if already booked or overlapping) |
| `GET /api/bookings/mine` | `student` \| `interviewer` | `?status=...` | `200 { bookings: BookingDTO[] }` |
| `GET /api/bookings/:id` | `student` (owner) \| `interviewer` (owner) | — | `200 { booking }` (404 otherwise) |
| `PATCH /api/bookings/:id/confirm` | `interviewer` (owner) | — | `200 { booking }` |
| `PATCH /api/bookings/:id/cancel` | `student` \| `interviewer` (owner) | `{ reason? }` | `200 { booking }` |
| `PATCH /api/bookings/:id/complete` | `interviewer` (owner) | — | `200 { booking }` |
| `POST /api/bookings/:id/feedback` | `interviewer` (owner) | `{ scores: { dsa, communication, projectKnowledge }, strengths, improvements, comments? }` | `201 { feedback }` |
| `GET /api/bookings/:id/feedback` | `student` (owner) \| `interviewer` (owner) | — | `200 { feedback }` (404 otherwise) |
| `GET /api/progress/me` | `student` | — | `200 { progress: ProgressDTO }` |
| `GET /api/notifications` | Authenticated | — | `200 { notifications: NotificationDTO[], unreadCount: number }` |
| `PATCH /api/notifications/:id/read` | Authenticated (owner) | — | `200 { notification }` (404 otherwise) |
| `PATCH /api/notifications/read-all` | Authenticated | — | `200 { updated: number }` |
| `GET /api/admin/users` | `admin` | `?search=...&role=...&isActive=...` | `200 { users: AdminUserDTO[] }` |
| `PATCH /api/admin/users/:id` | `admin` | `{ isActive: boolean }` | `200 { user }` (invalidates user's tokens) |
| `GET /api/admin/stats` | `admin` | — | `200 { stats: AdminStatsDTO }` |
| `GET /api/emails/outbox` | `admin` | — | `200 { emails: EmailPreviewDTO[] }` (dev email log) |

All mutation endpoints verify CSRF protection (`Origin` matching configured/request host or `X-Requested-With: PeerPrep`).
Every non-public route enforces default-deny auth and object-level ownership checks returning **404** (never 403) when an ID belongs to another user.

---

## 5. Threat Model Summary

1. **Double booking & race conditions**: Atomic slot claim (`findOneAndUpdate({ _id, isBooked: false })` + unique partial index on `bookings.slotId` + per-slot async mutex in preview store) and student overlapping-booking guard.
2. **Broken Access Control / IDOR**: Default-deny auth middleware, reusable `requireRole(...)`, owner scoping on every DB query returning `404` for foreign IDs, client-sent roles/IDs ignored (`admin` impossible via register).
3. **Auth & Session Attacks**: bcrypt cost 12, common password blocklist + min 12 chars, generic login error messages, temporary lockout after 5 failures, short-lived JWT access token (15m) + rotating refresh tokens (hashed in DB) in `HttpOnly; Secure; SameSite` cookies (with `SameSite=None; Partitioned` compatibility for iframe preview over HTTPS), CSRF origin/header verification, deactivated user token rejection via `isActive` + `tokenVersion`.
4. **NoSQL Injection & Mass Assignment**: Recursive key sanitizer rejecting `$` prefixes and `.` keys on body/query/params, strict Zod schemas (`.strict()` rejects unexpected keys), explicit field picking on every create/update, `mongoose.set('strictQuery', true)`.
5. **XSS & CSP**: Zero `dangerouslySetInnerHTML`, URL validation allowing only `https:`/`http:` (blocking `javascript:`/`data:`), strict Helmet CSP header, plain-text rendering of user content.
6. **Realtime / Socket.io Abuse**: Handshake auth using JWT cookie/token, private per-user room `user:<userId>`, event rate limit, strict payload cap (4KB), unknown events dropped.
7. **Abuse / DoS**: Global IP rate limiter + tighter auth/booking/feedback limits returning `429` with `Retry-After`, JSON payload cap `64kb`, email send cap per action.
8. **Information Disclosure**: `app.disable('x-powered-by')`, generic error responses with zero stack traces/paths/queries, pino log redaction for secrets/tokens/passwords/auth bodies, `.env` in `.gitignore` & `.dockerignore`, no source maps in production Vite build.

---

## 6. Project File List

- Root live preview & shared contract:
  - `server.ts`, `server/env.ts`, `server/logger.ts`, `server/security.ts`, `server/store.ts`, `server/email.ts`, `server/reminders.ts`, `server/sockets.ts`, `server/app.ts`
  - `shared/types.ts`, `shared/validation.ts`, `shared/stateMachine.ts`
  - `src/index.css`, `src/main.tsx`, `src/App.tsx`, `src/api/client.ts`, `src/auth/AuthContext.tsx`, `src/socket/SocketContext.tsx`
  - `src/components/ui/*` (Button, Card, Input, Select, Modal, Tabs, Badge, Toast, Skeleton, ProgressBar, SlotCard, EmptyState, AnimatedCounter)
  - `src/components/layout/AppShell.tsx`
  - `src/pages/*` (AuthPage, StudentHomePage, FindSlotsPage, MyBookingsPage, FeedbackPage, ProgressPage, InterviewerDashboardPage, AdminPage, NotificationsPage)
- Standalone MongoDB backend (`backend/`):
  - `backend/package.json`, `backend/tsconfig.json`, `backend/eslint.config.js`, `backend/Dockerfile`
  - `backend/src/config/env.ts`, `backend/src/config/db.ts`
  - `backend/src/models/{User,Slot,Booking,Feedback,Notification,ReminderLog}.ts`
  - `backend/src/middleware/{auth,sanitize,validate,rateLimit,errorHandler}.ts`
  - `backend/src/services/{authService,slotService,bookingService,feedbackService,progressService,notificationService,adminService}.ts`
  - `backend/src/controllers/*`, `backend/src/routes/*`, `backend/src/jobs/reminders.ts`, `backend/src/sockets/index.ts`, `backend/src/utils/{logger,email,jwt}.ts`
  - `backend/src/app.ts`, `backend/src/server.ts`
  - `backend/scripts/{seed,createAdmin}.ts`
  - `backend/tests/{stateMachine,concurrency,security,features}.test.ts`
- Infrastructure & docs:
  - `frontend/Dockerfile`, `frontend/nginx.conf`, `docker-compose.yml`, `scripts/generate-env.ts`
  - `.env.example`, `.gitignore`, `.dockerignore`, `.pre-commit-config.yaml`, `.husky/pre-commit`
  - `docs/PLAN.md`, `DECISIONS.md`, `PROGRESS.md`, `SECURITY.md`, `README.md`
  - `tests/app.test.ts` (executable Vitest + Supertest suite covering state machine, concurrency double-booking, overlap prevention, feedback rules, progress aggregation, reminder idempotency, and all security tests!)
