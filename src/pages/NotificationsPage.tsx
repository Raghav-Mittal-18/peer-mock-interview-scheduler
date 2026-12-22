import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { motion } from 'framer-motion';
import { ApiError, apiRequest, formatLocalDateTime } from '../api/client.ts';
import { useToast } from '../components/ui/ToastContext.tsx';
import type { NotificationDTO } from '../../shared/types.ts';
import { useSocket } from '../socket/SocketContext.tsx';
import { Button, Card, EmptyState, ErrorState, MOTION_EASE, Skeleton } from '../components/ui/primitives.tsx';

export function NotificationsPage() {
  const queryClient = useQueryClient();
  const { notify } = useToast();
  const { connected } = useSocket();

  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ['notifications'],
    queryFn: () => apiRequest<{ notifications: NotificationDTO[]; unreadCount: number }>('/notifications'),
  });

  const markReadMutation = useMutation({
    mutationFn: (id: string) =>
      apiRequest(`/notifications/${id}/read`, { method: 'PATCH' }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['notifications'] });
    },
    onError: (err) => {
      notify('Could not update notification', err instanceof ApiError ? err.message : 'Please try again.', 'error');
    },
  });

  const markAllMutation = useMutation({
    mutationFn: () => apiRequest('/notifications/read-all', { method: 'PATCH' }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['notifications'] });
    },
    onError: (err) => {
      notify('Could not mark all read', err instanceof ApiError ? err.message : 'Please try again.', 'error');
    },
  });

  const notifications = data?.notifications ?? [];
  const unreadCount = data?.unreadCount ?? 0;

  return (
    <div className="max-w-3xl space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div className="space-y-1">
          <h1 className="text-2xl sm:text-3xl font-bold text-[var(--text-primary)]">Notifications</h1>
          <p className="text-sm text-[var(--text-muted)]">
            {unreadCount} unread alert{unreadCount === 1 ? '' : 's'} ·{' '}
            <span>{connected ? 'Live updates connected' : 'Reconnecting'}</span>
          </p>
        </div>
        {unreadCount > 0 && (
          <Button variant="secondary" size="sm" loading={markAllMutation.isPending} onClick={() => markAllMutation.mutate()}>
            Mark all as read
          </Button>
        )}
      </div>

      {isError ? (
        <ErrorState onRetry={() => void refetch()} />
      ) : isLoading ? (
        <div className="space-y-3">
          <Skeleton className="h-20" />
          <Skeleton className="h-20" />
        </div>
      ) : notifications.length === 0 ? (
        <EmptyState
          title="No notifications yet"
          description="Live booking updates, confirmations, cancellations, and feedback alerts will appear here."
        />
      ) : (
        <div className="space-y-3">
          {notifications.map((n, idx) => (
            <motion.div
              key={n.id}
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.2, delay: Math.min(idx * 0.03, 0.2), ease: MOTION_EASE }}
            >
              <Card
                className={`flex flex-col sm:flex-row sm:items-center justify-between gap-4 ${
                  !n.read ? 'border-[var(--border-accent)]' : 'opacity-80'
                }`}
              >
                <div className="space-y-1 min-w-0">
                  <div className="flex items-center gap-2">
                    <h2 className="text-sm font-semibold text-[var(--text-primary)]">{n.title}</h2>
                    {!n.read && (
                      <span className="text-[11px] font-medium text-[var(--accent)]">Unread</span>
                    )}
                  </div>
                  <p className="text-sm text-[var(--text-secondary)]">{n.message}</p>
                  <p className="text-xs font-mono tabular-nums text-[var(--text-muted)]">
                    {formatLocalDateTime(n.createdAt)}
                  </p>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  {n.bookingId && (
                    <Link to="/bookings">
                      <Button variant="secondary" size="sm">View</Button>
                    </Link>
                  )}
                  {!n.read && (
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => markReadMutation.mutate(n.id)}
                    >
                      Mark read
                    </Button>
                  )}
                </div>
              </Card>
            </motion.div>
          ))}
        </div>
      )}
    </div>
  );
}
