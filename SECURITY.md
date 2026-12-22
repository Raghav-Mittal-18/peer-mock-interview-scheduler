# Security Documentation (`SECURITY.md`)

## Threat Model Summary
PeerPrep manages user credentials, personal schedules, feedback scores, and privileged admin controls. Primary risks addressed are:
1. Double booking and concurrent race conditions on interview slots.
2. Broken access control and IDOR across student/interviewer/admin resources.
3. Credential stuffing, weak passwords, session hijacking, CSRF, and deactivated-user token persistence.
4. NoSQL operator injection, mass assignment, and XSS via user-generated feedback or meeting links.
5. DoS/spam via unbounded payloads, missing rate limits, or unauthenticated Socket.io connections.
6. Secret leakage in source code, logs, Docker images, or client bundles.

## Implemented Safeguards

| Protection | Where It Lives | Details |
|---|---|---|
| Environment validation & fail-fast | `server/env.ts` | Zod validates all env vars. Production aborts startup if JWT secrets are missing/default/<32 chars, distinct check fails, `MONGODB_URI` is invalid, or `SMTP_HOST` is missing. |
| Secret redaction in logs | `server/logger.ts` | Pino redacts passwords, hashes, tokens, cookies, Authorization headers, and SMTP passwords. |
| Strong passwords & bcrypt | `shared/validation.ts`, `server/security.ts` | Min 12 chars, mixed character classes, common-password blocklist, bcrypt cost 12, dummy constant-time hash comparison for unknown emails. |
| Short-lived JWT + rotating refresh | `server/security.ts`, `server/app.ts`, `backend/src/app.ts` | `HS256` with explicit algorithm, `issuer`, `audience`, and `exp`. Refresh tokens are SHA-256 hashed server-side with atomic rotation (`findOneAndUpdate` `$elemMatch`/`$pull`) and reuse detection revoking all sessions. |
| HttpOnly cookies + CSRF guard | `server/security.ts`, `backend/src/app.ts`, `src/api/client.ts` | Detects HTTPS per request (`isHttpsRequest`) so TLS emits `HttpOnly; Secure; SameSite=None; Partitioned` while local HTTP Docker uses `SameSite=Lax`. Verifies exact `Origin` match or same-host reverse-proxy headers plus `X-Requested-With: PeerPrep`. |
| Default-deny RBAC & IDOR 404 | `server/app.ts`, `backend/src/app.ts` | Every route after public `/health`, `/auth/bootstrap-status`, `/auth/setup-admin`, `/auth/register`, `/auth/login`, `/auth/refresh` requires auth. Foreign IDs return `404`. |
| Registration role lock & atomic admin claim | `shared/validation.ts`, `server/store.ts`, `backend/src/app.ts` | Only `student` or `interviewer` accepted. Admins can only be seeded via env vars or one-time locked `/auth/setup-admin` serialized via mutex / `CronLockModel`. |
| Account lockout & deactivation | `server/store.ts`, `backend/src/app.ts` | 5 consecutive failures (`$inc` atomic counter) trigger a 15-minute lockout. Deactivation increments `tokenVersion` and clears refresh hashes immediately. |
| Atomic double-booking & transition guards | `server/store.ts`, `backend/src/models/Booking.ts`, `backend/src/services/mongoServices.ts` | Atomic mutex / `findOneAndUpdate({ isBooked: false })` backed by unique partial index on `bookings.slotId`. Status transitions guard `{ _id, status: currentStatus }`. Blocks past-slot edits/bookings and overlapping student/interviewer times. |
| NoSQL injection & mass assignment | `shared/validation.ts`, `server/security.ts` | Recursive key scanner rejects keys starting with `$` or containing `.` or prototype keys (`__proto__`, `constructor`). Zod `.strict()` rejects unknown fields; Mongoose sets `strictQuery: true`. |
| Safe URLs & XSS prevention | `shared/validation.ts`, `src/pages/*` | Zero `dangerouslySetInnerHTML`. User text rendered as plain React nodes. Meeting links restricted to `https:`/`http:` and hidden on public `/slots`. |
| Security headers & strict CORS | `server/app.ts`, `frontend/nginx.conf` | Helmet CSP & Nginx CSP (`script-src 'self'`, `object-src 'none'`, `form-action 'self'`, narrow `'unsafe-inline'` strictly on `style-src`), `X-Content-Type-Options: nosniff`, `Referrer-Policy`, `Permissions-Policy`, `Cache-Control: no-store` on `/api/*`, HSTS in prod, exact-origin CORS with `credentials: true`. |
| Rate limiting & payload caps | `server/app.ts`, `server/email.ts`, `frontend/nginx.conf` | Global, auth, booking, and feedback limiters returning `429` with `Retry-After`. JSON cap `64kb` (Nginx `128k`). Notifications capped at 100 returned while preserving exact `unreadCount`. Email send capped per recipient/hour. |
| Authenticated Socket.io | `server/sockets.ts`, `backend/src/sockets/index.ts`, `src/socket/SocketContext.tsx` | Handshake verifies JWT cookie/token, active user status, and same-host/allowlisted origins (`allowRequest`). Client refreshes token dynamically on reconnect. Isolates users into private `user:<id>` rooms, limits payload (`4KB`), rate-limits events, drops unknown events. |
| Error handling & hardening | `server/app.ts`, `backend/src/middleware/errorHandler.ts`, `Dockerfile`, `docker-compose.yml` | `x-powered-by` disabled, clean `400 INVALID_JSON` on malformed bodies, zero stack traces in client responses, 4-service Compose stack (`mongo`, `mailhog`, `backend`, `frontend` Nginx proxy), non-root slim images, MongoDB internal-only with least-privilege user. |

## Generating Secrets
```bash
node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
# Or generate a complete git-ignored local .env:
npx tsx scripts/generate-env.ts
```

## Secret Scanning & Rotation
```bash
# Scan full git history for leaked secrets
gitleaks detect --source . --verbose
```
If a secret is ever committed:
1. Rotate the credential immediately (generate a new JWT secret or DB/SMTP password).
2. Remove the secret from git history using `git filter-repo` or BFG Repo-Cleaner.
3. Force-push rewritten history with team coordination and revoke existing sessions.

## Pre-Deployment Checklist & Known Limitations
- Serve behind TLS/HTTPS termination so `Secure` cookies and `HSTS` activate automatically.
- Configure a managed MongoDB URI (e.g., Atlas free tier or secured internal replica set) with encrypted automated backups.
- Set `NODE_ENV=production`, strong distinct `JWT_ACCESS_SECRET` and `JWT_REFRESH_SECRET`, `SMTP_HOST`, and `ADMIN_EMAIL`/`ADMIN_PASSWORD`.
- Rate limiting uses in-memory storage per process; use a Redis store before running multiple horizontal API replicas.
- `mongod`, `docker`, and `gitleaks` binaries were unavailable in this build sandbox, so Docker Compose startup and `gitleaks` CLI execution must be run locally before production launch.
- The root workspace uses TypeScript 7.0.2, which `typescript-eslint` does not yet support; run `npm run lint` inside `backend/` (pinned to TypeScript 5.8.2) for full `eslint-plugin-security` static checks.
- Latest automated verification: **30/30 Vitest + Supertest tests passing** across 3 files (`tests/app.test.ts`, `tests/security-extended.test.ts`, `backend/tests/stateMachine.test.ts`), `bun audit` reported **0 vulnerabilities across 493 packages**, `tsc --noEmit` and `vite build` clean, `backend/src/server.ts` bundles cleanly via `esbuild`, and static grep scan returned zero hits.
