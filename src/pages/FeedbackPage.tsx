import { Link, useParams } from 'react-router-dom';
import { motion } from 'framer-motion';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft } from 'lucide-react';
import { ApiError, apiRequest, formatLocalDateTime } from '../api/client.ts';
import type { FeedbackDTO } from '../../shared/types.ts';
import { AnimatedCounter, Card, EmptyState, ErrorState, MOTION_EASE, ProgressBar, Skeleton } from '../components/ui/primitives.tsx';

export function FeedbackPage() {
  const { id } = useParams<{ id: string }>();

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['feedback', id],
    queryFn: () => apiRequest<{ feedback: FeedbackDTO }>(`/bookings/${id}/feedback`),
    enabled: Boolean(id),
  });

  if (isLoading) {
    return (
      <div className="space-y-4 max-w-3xl">
        <Skeleton className="h-10 w-48" />
        <Skeleton className="h-64" />
      </div>
    );
  }

  if (error || !data?.feedback) {
    const isNotFound = error instanceof ApiError && error.status === 404;
    return (
      <div className="max-w-3xl space-y-4">
        <Link
          to="/bookings"
          className="inline-flex items-center gap-1.5 text-sm text-[var(--text-muted)] hover:text-[var(--text-primary)]"
        >
          <ArrowLeft className="h-4 w-4" />
          Back to bookings
        </Link>
        {isNotFound || !error ? (
          <EmptyState
            title="Feedback unavailable"
            description="Feedback may not be submitted yet, or you do not have access to this session."
          />
        ) : (
          <ErrorState
            title="Unable to load feedback"
            description={error instanceof ApiError ? error.message : 'Please try again.'}
            onRetry={() => void refetch()}
          />
        )}
      </div>
    );
  }

  const fb = data.feedback;

  return (
    <motion.div
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.25, ease: MOTION_EASE }}
      className="max-w-3xl space-y-6"
    >
      <Link
        to="/bookings"
        className="inline-flex items-center gap-1.5 text-sm text-[var(--text-muted)] hover:text-[var(--text-primary)]"
      >
        <ArrowLeft className="h-4 w-4" />
        Back to bookings
      </Link>

      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <p className="text-xs font-medium text-[var(--text-muted)]">
            {fb.topic} · {formatLocalDateTime(fb.sessionDate)}
          </p>
          <h1 className="mt-1 text-2xl sm:text-3xl font-bold text-[var(--text-primary)]">
            Interview feedback
          </h1>
          <p className="mt-1 text-sm text-[var(--text-secondary)]">
            Reviewed by {fb.interviewerName} for {fb.studentName}
          </p>
        </div>

        <div className="text-left sm:text-right">
          <p className="text-xs text-[var(--text-muted)]">Overall score</p>
          <p className="text-3xl font-bold text-[var(--accent)]">
            <AnimatedCounter value={fb.overallScore} decimals={1} suffix="/10" />
          </p>
        </div>
      </div>

      <Card className="space-y-5">
        <h2 className="text-base font-semibold text-[var(--text-primary)]">Rubric breakdown</h2>
        <div className="space-y-4">
          <ProgressBar label="Data structures & algorithms" value={fb.scores.dsa} />
          <ProgressBar label="Communication clarity" value={fb.scores.communication} />
          <ProgressBar label="Project & systems knowledge" value={fb.scores.projectKnowledge} />
        </div>
      </Card>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <Card className="space-y-2">
          <h2 className="text-sm font-semibold text-[var(--status-completed)]">Strengths</h2>
          <p className="text-sm text-[var(--text-secondary)] leading-relaxed whitespace-pre-line">
            {fb.strengths}
          </p>
        </Card>

        <Card className="space-y-2">
          <h2 className="text-sm font-semibold text-[var(--status-pending)]">Areas to improve</h2>
          <p className="text-sm text-[var(--text-secondary)] leading-relaxed whitespace-pre-line">
            {fb.improvements}
          </p>
        </Card>
      </div>

      {fb.comments && (
        <Card className="space-y-2">
          <h2 className="text-sm font-semibold text-[var(--text-primary)]">Additional notes</h2>
          <p className="text-sm text-[var(--text-secondary)] leading-relaxed whitespace-pre-line">
            {fb.comments}
          </p>
        </Card>
      )}
    </motion.div>
  );
}
