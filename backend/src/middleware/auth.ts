import type { NextFunction, Request, Response } from 'express';
import type { BackendConfig } from '../config/env.ts';
import type { Role } from '../../../shared/types.ts';
import { UserModel } from '../models/User.ts';
import { ACCESS_COOKIE } from './sanitize.ts';
import { verifyAccessToken } from '../utils/jwt.ts';

export interface AuthUser {
  id: string;
  name: string;
  email: string;
  role: Role;
  tokenVersion: number;
}

declare global {
  namespace Express {
    interface Request {
      authUser?: AuthUser;
    }
  }
}

export function requireAuth(config: BackendConfig) {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const cookieToken = req.cookies?.[ACCESS_COOKIE];
    const authHeader = req.headers.authorization;
    const bearer = typeof authHeader === 'string' && authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    const token = typeof cookieToken === 'string' && cookieToken ? cookieToken : bearer;

    if (!token) {
      res.status(401).json({ error: 'Authentication required', code: 'UNAUTHENTICATED' });
      return;
    }

    try {
      const payload = verifyAccessToken(config, token);
      const user = await UserModel.findById(payload.sub).select('name email role isActive tokenVersion').lean();
      if (!user || !user.isActive || user.tokenVersion !== payload.tv) {
        res.status(401).json({ error: 'Session expired or deactivated', code: 'SESSION_INVALID' });
        return;
      }
      req.authUser = {
        id: String(user._id),
        name: user.name,
        email: user.email,
        role: user.role,
        tokenVersion: user.tokenVersion,
      };
      next();
    } catch {
      res.status(401).json({ error: 'Invalid or expired session token', code: 'TOKEN_INVALID' });
    }
  };
}

export function requireRole(...roles: Role[]) {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (!req.authUser) {
      res.status(401).json({ error: 'Authentication required', code: 'UNAUTHENTICATED' });
      return;
    }
    if (!roles.includes(req.authUser.role)) {
      res.status(403).json({ error: 'You do not have permission for this action', code: 'FORBIDDEN' });
      return;
    }
    next();
  };
}
