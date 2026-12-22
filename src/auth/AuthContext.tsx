import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { apiRequest, setInMemoryAccessToken, setUnauthorizedHandler } from '../api/client.ts';
import type { PublicRole, Topic, UserDTO } from '../../shared/types.ts';

interface AuthContextValue {
  user: UserDTO | null;
  loading: boolean;
  adminSetupRequired: boolean;
  sessionExpiredNotice: boolean;
  clearSessionExpiredNotice: () => void;
  login: (email: string, password: string) => Promise<UserDTO>;
  register: (payload: {
    name: string;
    email: string;
    password: string;
    role: PublicRole;
    bio?: string;
    specialties?: Topic[];
  }) => Promise<UserDTO>;
  setupAdmin: (payload: { name: string; email: string; password: string }) => Promise<UserDTO>;
  logout: () => Promise<void>;
  refreshBootstrap: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<UserDTO | null>(null);
  const [loading, setLoading] = useState(true);
  const [adminSetupRequired, setAdminSetupRequired] = useState(false);
  const [sessionExpiredNotice, setSessionExpiredNotice] = useState(false);
  const queryClient = useQueryClient();

  const refreshBootstrap = useCallback(async () => {
    try {
      const status = await apiRequest<{ adminSetupRequired: boolean }>('/auth/bootstrap-status', {
        skipAuthRefresh: true,
      });
      setAdminSetupRequired(status.adminSetupRequired);
    } catch {
      setAdminSetupRequired(false);
    }
  }, []);

  useEffect(() => {
    setUnauthorizedHandler(() => {
      setUser((current) => {
        if (current) {
          setSessionExpiredNotice(true);
        }
        return null;
      });
      queryClient.clear();
    });

    (async () => {
      await refreshBootstrap();
      try {
        const res = await apiRequest<{ user: UserDTO }>('/auth/me', { skipAuthRefresh: false });
        setUser(res.user);
      } catch {
        setUser(null);
      } finally {
        setLoading(false);
      }
    })();
  }, [queryClient, refreshBootstrap]);

  const login = useCallback(async (email: string, password: string) => {
    const res = await apiRequest<{ user: UserDTO; accessToken?: string }>('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
      skipAuthRefresh: true,
    });
    setInMemoryAccessToken(res.accessToken ?? null);
    setSessionExpiredNotice(false);
    queryClient.clear();
    setUser(res.user);
    return res.user;
  }, [queryClient]);

  const register = useCallback(
    async (payload: {
      name: string;
      email: string;
      password: string;
      role: PublicRole;
      bio?: string;
      specialties?: Topic[];
    }) => {
      const res = await apiRequest<{ user: UserDTO; accessToken?: string }>('/auth/register', {
        method: 'POST',
        body: JSON.stringify(payload),
        skipAuthRefresh: true,
      });
      setInMemoryAccessToken(res.accessToken ?? null);
      setSessionExpiredNotice(false);
      queryClient.clear();
      setUser(res.user);
      return res.user;
    },
    [queryClient],
  );

  const setupAdmin = useCallback(
    async (payload: { name: string; email: string; password: string }) => {
      const res = await apiRequest<{ user: UserDTO; accessToken?: string }>('/auth/setup-admin', {
        method: 'POST',
        body: JSON.stringify(payload),
        skipAuthRefresh: true,
      });
      setInMemoryAccessToken(res.accessToken ?? null);
      setAdminSetupRequired(false);
      setSessionExpiredNotice(false);
      queryClient.clear();
      setUser(res.user);
      return res.user;
    },
    [queryClient],
  );

  const logout = useCallback(async () => {
    try {
      await apiRequest('/auth/logout', { method: 'POST', skipAuthRefresh: true });
    } catch {
      // Clear local session regardless
    }
    setInMemoryAccessToken(null);
    setUser(null);
    queryClient.clear();
  }, [queryClient]);

  return (
    <AuthContext.Provider
      value={{
        user,
        loading,
        adminSetupRequired,
        sessionExpiredNotice,
        clearSessionExpiredNotice: () => setSessionExpiredNotice(false),
        login,
        register,
        setupAdmin,
        logout,
        refreshBootstrap,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}
