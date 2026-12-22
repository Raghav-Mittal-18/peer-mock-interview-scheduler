import type { Server as HttpServer } from 'node:http';
import { Server } from 'socket.io';
import type { AppConfig } from './env.ts';
import type { PeerPrepStore } from './store.ts';
import type { Logger } from './logger.ts';
import { ACCESS_COOKIE_NAME, extractOriginHeaderHost, verifyAccessToken } from './security.ts';
import type { NotificationDTO } from '../shared/types.ts';

function parseCookieHeader(cookieHeader: string | undefined): Record<string, string> {
  const result: Record<string, string> = {};
  if (!cookieHeader) return result;
  for (const part of cookieHeader.split(';')) {
    const eqIndex = part.indexOf('=');
    if (eqIndex <= 0) continue;
    const key = part.slice(0, eqIndex).trim();
    const val = part.slice(eqIndex + 1).trim();
    try {
      result[key] = decodeURIComponent(val);
    } catch {
      result[key] = val;
    }
  }
  return result;
}

export interface SocketRuntime {
  io: Server;
  emitNotification: (userId: string, notification: NotificationDTO) => void;
  close: () => Promise<void>;
}

const ALLOWED_CLIENT_EVENTS = new Set(['notifications:ping']);
const MAX_EVENTS_PER_WINDOW = 20;
const WINDOW_MS = 10_000;

function isSocketOriginAllowed(
  config: AppConfig,
  origin: string | undefined,
  hostHeader: string | undefined,
  forwardedHostHeader: string | undefined,
): boolean {
  if (!origin) return true;
  const normalized = origin.trim().replace(/\/+$/, '');
  if (config.allowedOrigins.includes(normalized)) return true;

  const originHost = extractOriginHeaderHost(normalized);
  if (!originHost) return false;
  const forwardedHost = typeof forwardedHostHeader === 'string'
    ? forwardedHostHeader.split(',')[0].trim().toLowerCase()
    : '';
  const directHost = (hostHeader ?? '').toLowerCase();
  return originHost === forwardedHost || originHost === directHost;
}

export function attachSocketServer(
  httpServer: HttpServer,
  config: AppConfig,
  store: PeerPrepStore,
  logger: Logger,
): SocketRuntime {
  const io = new Server(httpServer, {
    maxHttpBufferSize: 4096,
    allowRequest: (req, callback) => {
      const origin = typeof req.headers.origin === 'string' ? req.headers.origin : undefined;
      const forwardedHost = typeof req.headers['x-forwarded-host'] === 'string' ? req.headers['x-forwarded-host'] : undefined;
      if (isSocketOriginAllowed(config, origin, req.headers.host, forwardedHost)) {
        callback(null, true);
      } else {
        callback('Origin not allowed', false);
      }
    },
    serveClient: false,
  });

  io.use((socket, next) => {
    const cookies = parseCookieHeader(socket.handshake.headers.cookie);
    const cookieToken = cookies[ACCESS_COOKIE_NAME];
    const authToken =
      typeof socket.handshake.auth?.token === 'string' ? socket.handshake.auth.token : undefined;
    const rawToken = cookieToken || authToken;

    if (!rawToken) {
      next(new Error('Authentication required'));
      return;
    }

    try {
      const payload = verifyAccessToken(config, rawToken);
      const user = store.findUserById(payload.sub);
      if (!user || !user.isActive || user.tokenVersion !== payload.tv) {
        next(new Error('Session is no longer valid'));
        return;
      }
      socket.data.userId = user.id;
      socket.data.role = user.role;
      next();
    } catch {
      next(new Error('Invalid authentication token'));
    }
  });

  io.on('connection', (socket) => {
    const userId = socket.data.userId as string;
    const roomName = `user:${userId}`;
    void socket.join(roomName);

    let eventTimestamps: number[] = [];

    // Rate limit incoming socket events and ignore unknown events
    socket.use(([eventName], next) => {
      const now = Date.now();
      eventTimestamps = eventTimestamps.filter((ts) => now - ts < WINDOW_MS);
      if (eventTimestamps.length >= MAX_EVENTS_PER_WINDOW) {
        logger.warn({ userId }, 'Socket event rate limit hit');
        return;
      }
      eventTimestamps.push(now);
      if (!ALLOWED_CLIENT_EVENTS.has(String(eventName))) {
        return;
      }
      next();
    });

    socket.on('notifications:ping', (ack) => {
      if (typeof ack === 'function') {
        ack({ ok: true });
      }
    });
  });

  return {
    io,
    emitNotification: (userId: string, notification: NotificationDTO) => {
      io.to(`user:${userId}`).emit('notification:new', notification);
    },
    close: () =>
      new Promise<void>((resolve) => {
        io.close(() => resolve());
      }),
  };
}
