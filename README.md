# PeerPrep — Peer Mock Interview Scheduler

A secure, full-stack TypeScript MERN platform where students book peer mock interviews with senior interviewers, receive structured score-based feedback, and track progress over time with real-time notifications.

## Architecture

```text
React 19 + Vite + Tailwind v4 + Framer Motion + Recharts
  |  (HttpOnly cookies, X-Requested-With CSRF header, Socket.io WSS)
  v
Express + TypeScript + Zod + Helmet CSP + Rate Limiter + node-cron
  |
  +---> MongoDB / Mongoose (internal Docker network, unique partial indexes)
  |     (or atomic concurrency-safe store in zero-config preview mode)
  +---> Nodemailer (MailHog on port 1025 in Docker / JSON outbox in dev)
```

## Booking State Machine

```text
  Student creates
        |
        v
   [ Pending ] ---- Interviewer confirms ----> [ Confirmed ]
     |    |                                       |    |
  Student |                                    Student |
  or Int. | cancels                            or Int. | completes
     v    v                                       v    v
  [ Cancelled ] <---------------------------------+  [ Completed ]
                                                          |
                                                Interviewer submits
                                                 feedback (once)
```

Every invalid transition (e.g. `Pending -> Completed`, `Completed -> Cancelled`, `Cancelled -> Confirmed`) is rejected server-side with `409 Conflict`.

## Double-Booking Prevention

Two students clicking **Book** on the same slot at the same millisecond can never both succeed:
1. **Atomic Conditional Claim**: MongoDB uses `Slot.findOneAndUpdate({ _id, isBooked: false }, { $set: { isBooked: true } })`; preview mode serializes claims through an async mutex.
2. **Unique Partial Index**: `bookings` enforces a unique index on `{ slotId: 1 }` filtered to `{ status: { $in: ['Pending', 'Confirmed', 'Completed'] } }`.
3. **Overlap Guard**: Both slot creation (per interviewer) and booking creation (per student) reject overlapping time intervals with `409 Conflict`.

## Local Setup (macOS / Linux / Windows)

### 1. Install dependencies & generate local secrets
```bash
npm install
npx tsx scripts/generate-env.ts
```
Generated development secrets and the initial `ADMIN_PASSWORD` are written only to the git-ignored `.env` file (mode `0600`). Do not commit or print `.env`.

### 2. Run in development (zero-config preview)
```bash
npm run dev
```
Open `http://localhost:3000`.
- If `ADMIN_PASSWORD` is unset, the Login page displays a one-time **Admin setup** tab to claim the admin account.
- Students and interviewers can register directly from **Create account**.

### 3. Run full Docker stack (MongoDB + MailHog + Backend + Nginx Frontend)
```bash
docker compose up --build
```
- Frontend (Nginx serving built static assets and reverse-proxying `/api/` + `/socket.io/`): `http://localhost:3000`
- MailHog email preview: `http://127.0.0.1:8025`
- Backend API (`backend/Dockerfile` running `node dist/backend/src/server.js`): internal-only on the Docker network behind Nginx
- MongoDB runs strictly on an internal Docker network (port is not published to the host) with a dedicated least-privilege `peerprep_app` user.
- Note: Running the root `server.ts` with `MONGODB_URI` set automatically connects to the real MongoDB backend (`createBackendApp`, Socket.io, and cron reminders). Without `MONGODB_URI`, it runs in explicit `preview-atomic-store` mode.

### 4. Run tests & build
```bash
npm test
npm run lint
npm run build
# Inside standalone backend (pinned TypeScript 5.8.2 with eslint-plugin-security):
cd backend && npm install && npm run lint && npm run build
```

## Example `curl` Requests

```bash
# Health check
curl http://localhost:3000/api/health

# Register a student (stores httpOnly cookies in cookies.txt)
curl -c cookies.txt -X POST http://localhost:3000/api/auth/register \
  -H "Content-Type: application/json" \
  -H "X-Requested-With: PeerPrep" \
  -d '{"name":"Test Student","email":"student@example.edu","password":"StrongPassword!23","role":"student"}'

# Browse open slots
curl -b cookies.txt http://localhost:3000/api/slots
```

## Files
- `docs/PLAN.md` — Architecture, API contract, data model, state machine, threat model.
- `SECURITY.md` — Security safeguards, audit commands, secret rotation, limitations.
- `DECISIONS.md` — Design and engineering decisions.
- `PROGRESS.md` — Milestone progress log.
- `backend/src/models/`, `backend/src/utils/dto.ts`, & `backend/src/services/mongoServices.ts` — Full Mongoose schemas, unique partial indexes, strict DTO serializers, atomic `findOneAndUpdate`, and aggregation pipelines.
