import type { Server as HttpServer } from 'node:http';
import { Server } from 'socket.io';
import type { Logger } from 'pino';
import type { BackendConfig } from '../config/env.ts';
import { UserModel } from '../models/User.ts';
import { ACCESS_COOKIE } from '../middleware/sanitize.ts';
import { verifyAccessToken } from '../utils/jwt.ts';

function parseCookies(header?: string): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    try {
      out[k] = decodeURIComponent(v);
    } catch {
      out[k] = v;
    }
  }
  return out;
}

function isSocketOriginAllowed(config: BackendConfig, origin: string | undefined, hostHeader: string | undefined, forwardedHostHeader: string | undefined): boolean {
  if (!origin) return true;
  const normalized = origin.trim().replace(/\/+$/, '');
  if (config.allowedOrigins.includes(normalized)) return true;

  try {
    const originHost = new URL(normalized).host.toLowerCase();
    const forwardedHost = typeof forwardedHostHeader === 'string'
      ? forwardedHostHeader.split(',')[0].trim().toLowerCase()
      : '';
    const directHost = (hostHeader ?? '').toLowerCase();
    return Boolean(originHost && (originHost === forwardedHost || originHost === directHost));
  } catch {
    return false;
  }
}

export function attachMongoSockets(httpServer: HttpServer, config: BackendConfig, logger: Logger) {
  const io = new Server(httpServer, {
    maxHttpBufferSize: 4096,
    serveClient: false,
    allowRequest: (req, callback) => {
      const origin = typeof req.headers.origin === 'string' ? req.headers.origin : undefined;
      const forwardedHost = typeof req.headers['x-forwarded-host'] === 'string' ? req.headers['x-forwarded-host'] : undefined;
      if (isSocketOriginAllowed(config, origin, req.headers.host, forwardedHost)) {
        callback(null, true);
      } else {
        callback('Origin not allowed', false);
      }
    },
  });

  io.use(async (socket, next) => {
    const cookies = parseCookies(socket.handshake.headers.cookie);
    const token = cookies[ACCESS_COOKIE] || (typeof socket.handshake.auth?.token === 'string' ? socket.handshake.auth.token : '');
    if (!token) {
      next(new Error('Authentication required'));
      return;
    }
    try {
      const payload = verifyAccessToken(config, token);
      const user = await UserModel.findById(payload.sub).select('isActive tokenVersion role').lean();
      if (!user || !user.isActive || user.tokenVersion !== payload.tv) {
        next(new Error('Session invalid'));
        return;
      }
      socket.data.userId = String(user._id);
      socket.data.role = user.role;
      next();
    } catch {
      next(new Error('Invalid token'));
    }
  });

  io.on('connection', (socket) => {
    void socket.join(`user:${String(socket.data.userId)}`);
    let recent: number[] = [];
    socket.use(([eventName], next) => {
      const now = Date.now();
      recent = recent.filter((t) => now - t < 10_000);
      if (recent.length >= 20) {
        logger.warn({ userId: socket.data.userId }, 'Socket event rate limited');
        return;
      }
      recent.push(now);
      if (eventName !== 'notifications:ping') return;
      next();
    });
    socket.on('notifications:ping', (ack) => {
      if (typeof ack === 'function') ack({ ok: true });
    });
  });

  return {
    io,
    emitNotification: (userId: string, payload: unknown) => {
      io.to(`user:${userId}`).emit('notification:new', payload);
    },
  };
}
