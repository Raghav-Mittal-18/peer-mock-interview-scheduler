import React, { useEffect, useRef, useState } from 'react';
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bell, LogOut, Menu, X } from 'lucide-react';
import { useAuth } from '../../auth/AuthContext.tsx';
import { useSocket } from '../../socket/SocketContext.tsx';
import { apiRequest, formatLocalDateTime } from '../../api/client.ts';
import type { NotificationDTO } from '../../../shared/types.ts';
import { Button, MOTION_EASE } from '../ui/primitives.tsx';

export function AmbientBackground() {
  return (
    <div className="fixed inset-0 -z-10 overflow-hidden ambient-canvas pointer-events-none" aria-hidden="true">
      <div
        className="ambient-blob absolute -top-32 -left-24 h-[420px] w-[420px] rounded-full opacity-[0.14]"
        style={{ background: 'radial-gradient(circle, var(--accent) 0%, transparent 70%)' }}
      />
      <div
        className="ambient-blob-delayed absolute top-1/3 -right-28 h-[380px] w-[380px] rounded-full opacity-[0.10]"
        style={{ background: 'radial-gradient(circle, #0284c7 0%, transparent 70%)' }}
      />
    </div>
  );
}

export function AppShell({ children }: { children: React.ReactNode }) {
  const { user, logout } = useAuth();
  const { pulseKey } = useSocket();
  const navigate = useNavigate();
  const location = useLocation();
  const queryClient = useQueryClient();
  const [bellOpen, setBellOpen] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const dropdownRef = useRef<HTMLDivElement>(null);

  const { data: notifData } = useQuery({
    queryKey: ['notifications'],
    queryFn: () => apiRequest<{ notifications: NotificationDTO[]; unreadCount: number }>('/notifications'),
    enabled: Boolean(user),
  });

  const markReadMutation = useMutation({
    mutationFn: (id: string) =>
      apiRequest<{ notification: NotificationDTO }>(`/notifications/${id}/read`, { method: 'PATCH' }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['notifications'] });
    },
  });

  useEffect(() => {
    setBellOpen(false);
    setMobileMenuOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setBellOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setBellOpen(false);
        setMobileMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, []);

  const navItems =
    user?.role === 'admin'
      ? [
          { to: '/admin', label: 'Overview' },
          { to: '/notifications', label: 'Notifications' },
        ]
      : user?.role === 'interviewer'
        ? [
            { to: '/interviewer', label: 'Dashboard' },
            { to: '/slots', label: 'Open Slots' },
            { to: '/bookings', label: 'Sessions' },
            { to: '/notifications', label: 'Notifications' },
          ]
        : [
            { to: '/', label: 'Home' },
            { to: '/slots', label: 'Find Slots' },
            { to: '/bookings', label: 'My Bookings' },
            { to: '/progress', label: 'Progress' },
            { to: '/notifications', label: 'Notifications' },
          ];

  const unreadCount = notifData?.unreadCount ?? 0;
  const recentNotifications = (notifData?.notifications ?? []).slice(0, 5);

  const handleLogout = async () => {
    await logout();
    navigate('/login');
  };

  return (
    <div className="min-h-screen flex flex-col">
      <AmbientBackground />

      <header className="sticky top-0 z-40 border-b border-[var(--border-subtle)] bg-[rgba(9,14,22,0.82)] backdrop-blur-xl">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-8">
          <Link
            to={user?.role === 'admin' ? '/admin' : user?.role === 'interviewer' ? '/interviewer' : '/'}
            className="font-display text-lg font-bold tracking-tight text-[var(--text-primary)] whitespace-nowrap shrink-0"
          >
            PeerPrep
          </Link>

          <nav className="hidden md:flex items-center gap-6" aria-label="Primary">
            {navItems.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.to === '/'}
                className={({ isActive }) =>
                  `text-sm whitespace-nowrap shrink-0 transition-colors py-1 border-b-2 ${
                    isActive
                      ? 'text-[var(--text-primary)] font-medium border-[var(--accent)]'
                      : 'text-[var(--text-muted)] hover:text-[var(--text-primary)] border-transparent'
                  }`
                }
              >
                {item.label}
              </NavLink>
            ))}
          </nav>

          <div className="flex items-center gap-2 shrink-0">
            <div className="relative" ref={dropdownRef}>
              <button
                type="button"
                onClick={() => setBellOpen((o) => !o)}
                aria-label={`Notifications (${unreadCount} unread)`}
                aria-expanded={bellOpen}
                aria-haspopup="menu"
                className="relative p-2 rounded-[var(--radius-sm)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] transition-colors cursor-pointer"
              >
                <motion.div
                  key={pulseKey}
                  animate={pulseKey > 0 ? { rotate: [0, -14, 14, -8, 8, 0] } : {}}
                  transition={{ duration: 0.45 }}
                >
                  <Bell className="h-4.5 w-4.5" />
                </motion.div>
                {unreadCount > 0 && (
                  <motion.span
                    key={`badge-${unreadCount}`}
                    initial={{ scale: 0.6, opacity: 0 }}
                    animate={{ scale: 1, opacity: 1 }}
                    className="absolute top-1 right-1 min-w-[16px] h-4 px-1 rounded-full bg-[var(--accent)] text-[var(--accent-contrast)] text-[10px] font-bold font-mono tabular-nums flex items-center justify-center"
                  >
                    {unreadCount > 9 ? '9+' : unreadCount}
                  </motion.span>
                )}
              </button>

              <AnimatePresence>
                {bellOpen && (
                  <motion.div
                    initial={{ opacity: 0, y: 8, scale: 0.98 }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    exit={{ opacity: 0, y: 6, scale: 0.98 }}
                    transition={{ duration: 0.18, ease: MOTION_EASE }}
                    className="absolute right-0 mt-2 w-80 max-w-[90vw] glass-surface rounded-[var(--radius-md)] p-2 z-50"
                  >
                    <div className="flex items-center justify-between px-3 py-2 border-b border-[var(--border-subtle)]">
                      <span className="text-xs font-semibold text-[var(--text-primary)]">Notifications</span>
                      <Link
                        to="/notifications"
                        className="text-xs text-[var(--accent)] hover:underline whitespace-nowrap"
                      >
                        View all
                      </Link>
                    </div>
                    <div className="max-h-72 overflow-y-auto divide-y divide-[var(--border-subtle)]">
                      {recentNotifications.length === 0 ? (
                        <p className="px-3 py-6 text-xs text-center text-[var(--text-muted)]">
                          You are all caught up.
                        </p>
                      ) : (
                        recentNotifications.map((n) => (
                          <button
                            key={n.id}
                            type="button"
                            onClick={() => {
                              if (!n.read) markReadMutation.mutate(n.id);
                              setBellOpen(false);
                              navigate(n.bookingId ? '/bookings' : '/notifications');
                            }}
                            className={`w-full text-left px-3 py-2.5 hover:bg-[var(--bg-surface-hover)] transition-colors cursor-pointer ${
                              n.read ? 'opacity-70' : ''
                            }`}
                          >
                            <p className="text-xs font-medium text-[var(--text-primary)]">{n.title}</p>
                            <p className="mt-0.5 text-xs text-[var(--text-muted)] line-clamp-2">{n.message}</p>
                            <p className="mt-1 text-[11px] font-mono tabular-nums text-[var(--text-muted)]">
                              {formatLocalDateTime(n.createdAt)}
                            </p>
                          </button>
                        ))
                      )}
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>

            <Button
              variant="ghost"
              size="sm"
              onClick={handleLogout}
              className="hidden sm:inline-flex"
              aria-label="Sign out"
            >
              <LogOut className="h-4 w-4" />
              Sign out
            </Button>

            <button
              type="button"
              onClick={() => setMobileMenuOpen((o) => !o)}
              aria-label="Toggle navigation menu"
              aria-expanded={mobileMenuOpen}
              className="md:hidden p-2 rounded-[var(--radius-sm)] text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] cursor-pointer"
            >
              {mobileMenuOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
            </button>
          </div>
        </div>

        <AnimatePresence>
          {mobileMenuOpen && (
            <motion.div
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: 'auto' }}
              exit={{ opacity: 0, height: 0 }}
              className="md:hidden overflow-hidden border-t border-[var(--border-subtle)] bg-[var(--bg-canvas-elevated)]"
            >
              <div className="px-4 py-3 flex flex-col gap-1">
                {navItems.map((item) => (
                  <NavLink
                    key={item.to}
                    to={item.to}
                    end={item.to === '/'}
                    className={({ isActive }) =>
                      `px-3 py-2.5 rounded-[var(--radius-sm)] text-sm ${
                        isActive
                          ? 'bg-[var(--accent-muted)] text-[var(--accent)] font-medium'
                          : 'text-[var(--text-secondary)]'
                      }`
                    }
                  >
                    {item.label}
                  </NavLink>
                ))}
                <button
                  type="button"
                  onClick={handleLogout}
                  className="mt-2 px-3 py-2.5 text-left rounded-[var(--radius-sm)] text-sm text-[var(--status-cancelled)] hover:bg-[var(--status-cancelled-bg)] cursor-pointer"
                >
                  Sign out
                </button>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </header>

      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-8">
        <AnimatePresence mode="wait">
          <motion.div
            key={location.pathname}
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.22, ease: MOTION_EASE }}
          >
            {children}
          </motion.div>
        </AnimatePresence>
      </main>

      <footer className="border-t border-[var(--border-subtle)] mt-auto">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-5 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2 text-xs text-[var(--text-muted)]">
          <span>PeerPrep · Peer Mock Interview Scheduler</span>
          <span>Signed in as {user?.name} · {user?.role}</span>
        </div>
      </footer>
    </div>
  );
}
