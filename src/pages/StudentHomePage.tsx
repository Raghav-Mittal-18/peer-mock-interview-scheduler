import { Link } from 'react-router-dom';
import { motion } from 'framer-motion';
import { useQuery } from '@tanstack/react-query';
import { ArrowRight, Calendar } from 'lucide-react';
import { useAuth } from '../auth/AuthContext.tsx';
import { apiRequest, formatLocalDateTime } from '../api/client.ts';
import type { BookingDTO, ProgressDTO } from '../../shared/types.ts';
import {
  AnimatedCounter,
  Avatar,
  Button,
  Card,
  EmptyState,
  ErrorState,
  MOTION_EASE,
  Skeleton,
  StatusBadge,
} from '../components/ui/primitives.tsx';

export function StudentHomePage() {
  const { user } = useAuth();

  const {
    data: bookingsData,
    isLoading: loadingBookings,
    isError: bookingsError,
    refetch: refetchBookings,
  } = useQuery({
    queryKey: ['bookings', 'mine'],
    queryFn: () => apiRequest<{ bookings: BookingDTO[] }>('/bookings/mine'),
  });

  const {
    data: progressData,
    isLoading: loadingProgress,
    isError: progressError,
    refetch: refetchProgress,
  } = useQuery({
    queryKey: ['progress', 'me'],
    queryFn: () => apiRequest<{ progress: ProgressDTO }>('/progress/me'),
  });

  const upcoming = (bookingsData?.bookings ?? [])
    .filter((b) => b.status === 'Confirmed' || b.status === 'Pending')
    .sort((a, b) => a.startTime.localeCompare(b.startTime))
    .slice(0, 4);

  const progress = progressData?.progress;

  return (
    <div className="space-y-8">
      {/* Architectural split hero with generated study room visual */}
      <section className="glass-surface rounded-[var(--radius-lg)] overflow-hidden grid grid-cols-1 lg:grid-cols-12 items-stretch">
        <div className="lg:col-span-7 p-6 sm:p-8 lg:p-10 flex flex-col justify-between gap-6">
          <div className="space-y-4">
            <p className="text-xs font-medium text-[var(--text-muted)]">
              Student workspace · {user?.name}
            </p>
            <h1 className="text-3xl sm:text-4xl font-bold text-[var(--text-primary)] leading-tight max-w-xl">
              Sharpen your next technical interview with real peers.
            </h1>
            <p className="text-sm sm:text-base text-[var(--text-secondary)] max-w-lg leading-relaxed">
              Reserve an open slot with senior interviewers, review structured rubric scores after every round,
              and stay on top of your upcoming schedule.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <Link to="/slots">
              <Button size="lg">
                Find a slot
                <ArrowRight className="h-4 w-4" />
              </Button>
            </Link>
            <Link to="/progress">
              <Button variant="secondary" size="lg">
                View progress
              </Button>
            </Link>
          </div>
        </div>

        <div className="lg:col-span-5 relative min-h-[220px] lg:min-h-full">
          <img
            src="/src/assets/images/hero_mock_session_1797860665963.jpg"
            alt="Quiet study room prepared for a peer mock interview"
            referrerPolicy="no-referrer"
            className="h-full w-full object-cover lg:h-full"
          />
          <div
            className="absolute inset-0 bg-gradient-to-r from-[var(--bg-surface-solid)]/85 via-[var(--bg-surface-solid)]/25 to-transparent lg:block hidden"
            aria-hidden="true"
          />
          <div
            className="absolute inset-0 bg-gradient-to-t from-[var(--bg-surface-solid)]/70 via-transparent to-transparent lg:hidden"
            aria-hidden="true"
          />
        </div>
      </section>

      {/* Full-width 4-column quick stats strip */}
      <section className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        {[
          { label: 'Total sessions', value: progress?.totalSessions ?? 0, decimals: 0 },
          { label: 'Upcoming', value: progress?.upcomingSessions ?? upcoming.length, decimals: 0 },
          { label: 'Completed', value: progress?.completedSessions ?? 0, decimals: 0 },
          { label: 'Average score', value: progress?.averages.overall ?? 0, decimals: 1, suffix: '/10' },
        ].map((stat, idx) => (
          <motion.div
            key={stat.label}
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.28, delay: idx * 0.05, ease: MOTION_EASE }}
          >
            <Card className="h-full">
              <p className="text-xs font-medium text-[var(--text-muted)]">{stat.label}</p>
              <p className="mt-2 text-2xl sm:text-3xl font-bold text-[var(--text-primary)]">
                {loadingProgress ? (
                  <Skeleton className="h-8 w-20" />
                ) : (
                  <AnimatedCounter value={stat.value} decimals={stat.decimals} suffix={stat.suffix} />
                )}
              </p>
            </Card>
          </motion.div>
        ))}
        {progressError && (
          <div className="col-span-2 lg:col-span-4">
            <ErrorState
              title="Unable to load summary metrics"
              onRetry={() => void refetchProgress()}
            />
          </div>
        )}
      </section>

      {/* Upcoming interviews */}
      <section className="space-y-4">
        <div className="flex items-center justify-between gap-4">
          <h2 className="text-xl font-semibold text-[var(--text-primary)]">Upcoming interviews</h2>
          <Link to="/bookings" className="text-sm text-[var(--accent)] hover:underline whitespace-nowrap">
            Manage all
          </Link>
        </div>

        {bookingsError ? (
          <ErrorState
            title="Unable to load upcoming interviews"
            onRetry={() => void refetchBookings()}
          />
        ) : loadingBookings ? (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <Skeleton className="h-28" />
            <Skeleton className="h-28" />
          </div>
        ) : upcoming.length === 0 ? (
          <EmptyState
            title="No upcoming mock interviews"
            description="Browse open sessions from senior interviewers across DSA, System Design, Frontend, and HR."
            action={
              <Link to="/slots">
                <Button>
                  <Calendar className="h-4 w-4" />
                  Browse open slots
                </Button>
              </Link>
            }
          />
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {upcoming.map((booking, idx) => (
              <motion.div
                key={booking.id}
                initial={{ opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.25, delay: idx * 0.05, ease: MOTION_EASE }}
              >
                <Card className="h-full flex flex-col justify-between gap-4">
                  <div className="flex items-start justify-between gap-4">
                    <div className="flex items-center gap-3 min-w-0">
                      <Avatar src={booking.interviewerAvatarUrl} name={booking.interviewerName} size={42} />
                      <div className="min-w-0">
                        <h3 className="text-sm font-semibold text-[var(--text-primary)] truncate">
                          {booking.slotTitle}
                        </h3>
                        <p className="mt-0.5 text-xs text-[var(--text-muted)]">
                          {booking.interviewerName} · {booking.topic} · {booking.durationMinutes} min
                        </p>
                      </div>
                    </div>
                    <StatusBadge status={booking.status} />
                  </div>
                  <div className="flex items-center justify-between gap-3 pt-3 border-t border-[var(--border-subtle)] text-xs">
                    <span className="font-mono tabular-nums text-[var(--text-secondary)]">
                      {formatLocalDateTime(booking.startTime)}
                    </span>
                    <Link to="/bookings" className="text-[var(--accent)] hover:underline whitespace-nowrap">
                      Details
                    </Link>
                  </div>
                </Card>
              </motion.div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
