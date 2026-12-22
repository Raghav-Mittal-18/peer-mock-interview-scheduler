import { useState } from 'react';
import { Link } from 'react-router-dom';
import { motion } from 'framer-motion';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ExternalLink } from 'lucide-react';
import { useAuth } from '../auth/AuthContext.tsx';
import { ApiError, apiRequest, formatLocalDateTime } from '../api/client.ts';
import { useToast } from '../components/ui/ToastContext.tsx';
import type { BookingDTO, BookingStatus } from '../../shared/types.ts';
import { BOOKING_STATUSES } from '../../shared/types.ts';
import { isSafeHttpUrl } from '../../shared/validation.ts';
import {
  Avatar,
  Button,
  Card,
  EmptyState,
  ErrorState,
  Modal,
  MOTION_EASE,
  Skeleton,
  StatusBadge,
  Tabs,
  Textarea,
} from '../components/ui/primitives.tsx';

export function MyBookingsPage() {
  const { user } = useAuth();
  const { notify } = useToast();
  const queryClient = useQueryClient();

  const [statusTab, setStatusTab] = useState<BookingStatus>('Pending');
  const [cancelTarget, setCancelTarget] = useState<BookingDTO | null>(null);
  const [cancelReason, setCancelReason] = useState('');
  const [historyTarget, setHistoryTarget] = useState<BookingDTO | null>(null);

  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ['bookings', 'mine'],
    queryFn: () => apiRequest<{ bookings: BookingDTO[] }>('/bookings/mine'),
  });

  const actionMutation = useMutation({
    mutationFn: ({ id, action, reason }: { id: string; action: 'confirm' | 'cancel' | 'complete'; reason?: string }) =>
      apiRequest(`/bookings/${id}/${action}`, {
        method: 'PATCH',
        body: action === 'cancel' ? JSON.stringify({ reason: reason?.trim() || undefined }) : undefined,
      }),
    onSuccess: (_, vars) => {
      notify(
        vars.action === 'cancel'
          ? 'Booking cancelled'
          : vars.action === 'confirm'
            ? 'Booking confirmed'
            : 'Session completed',
        undefined,
        'success',
      );
      setCancelTarget(null);
      setCancelReason('');
      void queryClient.invalidateQueries({ queryKey: ['bookings'] });
      void queryClient.invalidateQueries({ queryKey: ['slots'] });
      void queryClient.invalidateQueries({ queryKey: ['progress'] });
      void queryClient.invalidateQueries({ queryKey: ['notifications'] });
    },
    onError: (err) => {
      notify(
        'Action failed',
        err instanceof ApiError ? (err.details?.[0]?.message || err.message) : 'Please try again.',
        'error',
      );
    },
  });

  const allBookings = data?.bookings ?? [];
  const filtered = allBookings.filter((b) => b.status === statusTab);

  const tabItems = BOOKING_STATUSES.map((st) => ({
    value: st,
    label: st,
    count: allBookings.filter((b) => b.status === st).length,
  }));

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div className="space-y-1">
          <h1 className="text-2xl sm:text-3xl font-bold text-[var(--text-primary)]">
            {user?.role === 'interviewer' ? 'Sessions' : 'My bookings'}
          </h1>
          <p className="text-sm text-[var(--text-muted)]">
            Track status transitions from Pending to Confirmed, Completed, or Cancelled.
          </p>
        </div>
        {user?.role === 'student' && (
          <Link to="/slots">
            <Button>Find a slot</Button>
          </Link>
        )}
      </div>

      <Tabs items={tabItems} active={statusTab} onChange={setStatusTab} />

      {isError ? (
        <ErrorState title="Unable to load bookings" onRetry={() => void refetch()} />
      ) : isLoading ? (
        <div className="space-y-3">
          <Skeleton className="h-28" />
          <Skeleton className="h-28" />
        </div>
      ) : filtered.length === 0 ? (
        <EmptyState
          title={`No ${statusTab.toLowerCase()} bookings`}
          description={
            user?.role === 'student'
              ? 'Reserve an open interview slot to see it appear here.'
              : 'Bookings on your published slots will appear here automatically.'
          }
          action={
            user?.role === 'student' ? (
              <Link to="/slots">
                <Button variant="secondary">Browse slots</Button>
              </Link>
            ) : undefined
          }
        />
      ) : (
        <div className="space-y-4">
          {filtered.map((booking, idx) => (
            <motion.div
              key={booking.id}
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.22, delay: idx * 0.04, ease: MOTION_EASE }}
            >
              <Card className="space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
                  <div className="flex items-start gap-3 min-w-0">
                    <Avatar src={booking.interviewerAvatarUrl} name={booking.interviewerName} size={42} />
                    <div className="min-w-0 space-y-1">
                      <h2 className="text-base font-semibold text-[var(--text-primary)]">
                        {booking.slotTitle}
                      </h2>
                      <p className="text-xs text-[var(--text-muted)]">
                        {user?.role === 'interviewer' ? `Student: ${booking.studentName}` : `Interviewer: ${booking.interviewerName}`}
                        {' · '}
                        {booking.topic}
                        {' · '}
                        {booking.durationMinutes} min
                      </p>
                      <p className="text-xs font-mono tabular-nums text-[var(--text-secondary)]">
                        {formatLocalDateTime(booking.startTime)}
                      </p>
                    </div>
                  </div>
                  <StatusBadge status={booking.status} />
                </div>

                {booking.notes && (
                  <p className="text-xs text-[var(--text-secondary)] bg-[var(--bg-input)] border border-[var(--border-subtle)] rounded-[var(--radius-sm)] px-3.5 py-2.5">
                    {booking.notes}
                  </p>
                )}

                {booking.cancellationReason && (
                  <p className="text-xs text-[var(--status-cancelled)]">
                    Reason: {booking.cancellationReason}
                  </p>
                )}

                <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-[var(--border-subtle)]">
                  <div>
                    {booking.meetingLink && isSafeHttpUrl(booking.meetingLink) && booking.status === 'Confirmed' && (
                      <a
                        href={booking.meetingLink}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--accent)] hover:underline"
                      >
                        Join meeting link
                        <ExternalLink className="h-3.5 w-3.5" />
                      </a>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {user?.role === 'interviewer' && booking.status === 'Pending' && (
                      <Button
                        size="sm"
                        loading={
                          actionMutation.isPending &&
                          actionMutation.variables?.id === booking.id &&
                          actionMutation.variables?.action === 'confirm'
                        }
                        onClick={() => actionMutation.mutate({ id: booking.id, action: 'confirm' })}
                      >
                        Confirm
                      </Button>
                    )}

                    {user?.role === 'interviewer' && booking.status === 'Confirmed' && (
                      <Button
                        size="sm"
                        loading={
                          actionMutation.isPending &&
                          actionMutation.variables?.id === booking.id &&
                          actionMutation.variables?.action === 'complete'
                        }
                        onClick={() => actionMutation.mutate({ id: booking.id, action: 'complete' })}
                      >
                        Mark completed
                      </Button>
                    )}

                    {(booking.status === 'Pending' || booking.status === 'Confirmed') && (
                      <Button
                        variant="danger"
                        size="sm"
                        onClick={() => {
                          setCancelTarget(booking);
                          setCancelReason('');
                        }}
                      >
                        Cancel booking
                      </Button>
                    )}

                    {booking.status === 'Completed' && booking.hasFeedback && (
                      <Link to={`/bookings/${booking.id}/feedback`}>
                        <Button variant="secondary" size="sm">
                          View feedback
                        </Button>
                      </Link>
                    )}

                    {booking.status === 'Completed' && !booking.hasFeedback && user?.role === 'interviewer' && (
                      <Link to="/interviewer">
                        <Button size="sm">Submit feedback</Button>
                      </Link>
                    )}

                    <Button variant="ghost" size="sm" onClick={() => setHistoryTarget(booking)}>
                      History
                    </Button>
                  </div>
                </div>
              </Card>
            </motion.div>
          ))}
        </div>
      )}

      <Modal
        open={Boolean(historyTarget)}
        onClose={() => setHistoryTarget(null)}
        title="Status history"
        description={historyTarget?.slotTitle}
      >
        <div className="space-y-3">
          {(historyTarget?.statusHistory ?? []).map((entry, i) => (
            <div
              key={`${entry.status}-${entry.at}-${i}`}
              className="flex items-center justify-between gap-3 rounded-[var(--radius-sm)] bg-[var(--bg-input)] border border-[var(--border-subtle)] px-3.5 py-2.5 text-xs"
            >
              <div className="space-y-0.5">
                <p className="font-semibold text-[var(--text-primary)]">{entry.status}</p>
                <p className="text-[var(--text-muted)]">By {entry.changedByName}</p>
                {entry.note && <p className="text-[var(--text-secondary)]">{entry.note}</p>}
              </div>
              <span className="font-mono tabular-nums text-[var(--text-secondary)] shrink-0">
                {formatLocalDateTime(entry.at)}
              </span>
            </div>
          ))}
        </div>
      </Modal>

      <Modal
        open={Boolean(cancelTarget)}
        onClose={() => setCancelTarget(null)}
        title="Cancel this booking?"
        description={
          cancelTarget
            ? `Cancelling "${cancelTarget.slotTitle}" releases the slot so another student can reserve it.`
            : undefined
        }
      >
        <div className="space-y-4">
          <Textarea
            label="Reason (optional)"
            value={cancelReason}
            onChange={(e) => setCancelReason(e.target.value)}
            placeholder="Let the other participant know why you are cancelling."
            maxLength={300}
          />
          <div className="flex items-center justify-end gap-2">
            <Button variant="secondary" onClick={() => setCancelTarget(null)}>
              Keep booking
            </Button>
            <Button
              variant="danger"
              loading={actionMutation.isPending}
              onClick={() => {
                if (cancelTarget) {
                  actionMutation.mutate({
                    id: cancelTarget.id,
                    action: 'cancel',
                    reason: cancelReason,
                  });
                }
              }}
            >
              Confirm cancellation
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
