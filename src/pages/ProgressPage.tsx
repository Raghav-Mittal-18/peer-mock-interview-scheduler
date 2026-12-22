import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  PolarAngleAxis,
  PolarGrid,
  PolarRadiusAxis,
  Radar,
  RadarChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { apiRequest } from '../api/client.ts';
import type { ProgressDTO } from '../../shared/types.ts';
import { AnimatedCounter, Button, Card, EmptyState, ErrorState, Skeleton } from '../components/ui/primitives.tsx';
import { CHART_COLORS, CHART_TOOLTIP_STYLE } from '../components/ui/chartTheme.ts';

export function ProgressPage() {
  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ['progress', 'me'],
    queryFn: () => apiRequest<{ progress: ProgressDTO }>('/progress/me'),
  });

  if (isLoading) {
    return (
      <div className="space-y-6">
        <Skeleton className="h-10 w-56" />
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          {[1, 2, 3, 4].map((n) => (
            <Skeleton key={n} className="h-24" />
          ))}
        </div>
        <Skeleton className="h-80" />
      </div>
    );
  }

  if (isError) {
    return (
      <div className="space-y-6">
        <div className="space-y-1">
          <h1 className="text-2xl sm:text-3xl font-bold text-[var(--text-primary)]">Progress analytics</h1>
          <p className="text-sm text-[var(--text-muted)]">
            Track rubric averages and trends as you complete peer interviews.
          </p>
        </div>
        <ErrorState
          title="Unable to load progress analytics"
          onRetry={() => void refetch()}
        />
      </div>
    );
  }

  const progress = data?.progress;

  if (!progress || progress.feedbackCount === 0) {
    return (
      <div className="space-y-6">
        <div className="space-y-1">
          <h1 className="text-2xl sm:text-3xl font-bold text-[var(--text-primary)]">Progress analytics</h1>
          <p className="text-sm text-[var(--text-muted)]">
            Track rubric averages and trends as you complete peer interviews.
          </p>
        </div>
        <EmptyState
          title="No scored sessions yet"
          description="Complete your first mock interview and receive interviewer feedback to unlock your trend charts."
          action={
            <Link to="/slots">
              <Button>Book a mock interview</Button>
            </Link>
          }
        />
      </div>
    );
  }

  const radarData = [
    { category: 'DSA', score: progress.averages.dsa },
    { category: 'Communication', score: progress.averages.communication },
    { category: 'Project depth', score: progress.averages.projectKnowledge },
  ];

  return (
    <div className="space-y-6">
      <div className="space-y-1">
        <h1 className="text-2xl sm:text-3xl font-bold text-[var(--text-primary)]">Progress analytics</h1>
        <p className="text-sm text-[var(--text-muted)]">
          Aggregated from {progress.feedbackCount} scored mock interview{progress.feedbackCount === 1 ? '' : 's'}.
        </p>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <Card>
          <p className="text-xs text-[var(--text-muted)]">Overall average</p>
          <p className="mt-2 text-3xl font-bold text-[var(--accent)]">
            <AnimatedCounter value={progress.averages.overall} decimals={1} suffix="/10" />
          </p>
        </Card>
        <Card>
          <p className="text-xs text-[var(--text-muted)]">DSA average</p>
          <p className="mt-2 text-3xl font-bold text-[var(--text-primary)]">
            <AnimatedCounter value={progress.averages.dsa} decimals={1} />
          </p>
        </Card>
        <Card>
          <p className="text-xs text-[var(--text-muted)]">Communication</p>
          <p className="mt-2 text-3xl font-bold text-[var(--text-primary)]">
            <AnimatedCounter value={progress.averages.communication} decimals={1} />
          </p>
        </Card>
        <Card>
          <p className="text-xs text-[var(--text-muted)]">Score trend</p>
          <p
            className="mt-2 text-3xl font-bold"
            style={{
              color:
                progress.trendDelta >= 0 ? 'var(--status-completed)' : 'var(--status-cancelled)',
            }}
          >
            <AnimatedCounter
              value={progress.trendDelta}
              decimals={1}
              prefix={progress.trendDelta > 0 ? '+' : ''}
              suffix={progress.trendDelta > 0 ? ' ↑' : progress.trendDelta < 0 ? ' ↓' : ''}
            />
          </p>
        </Card>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <Card className="lg:col-span-8 space-y-4">
          <h2 className="text-base font-semibold text-[var(--text-primary)]">Scores over time</h2>
          <div className="h-72 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={progress.timeline} margin={{ top: 8, right: 16, left: -12, bottom: 4 }}>
                <CartesianGrid strokeDasharray="3 3" stroke={CHART_COLORS.grid} />
                <XAxis dataKey="label" stroke={CHART_COLORS.axis} fontSize={12} />
                <YAxis domain={[0, 10]} stroke={CHART_COLORS.axis} fontSize={12} />
                <Tooltip contentStyle={CHART_TOOLTIP_STYLE} />
                <Legend wrapperStyle={{ fontSize: '12px' }} />
                <Line type="monotone" dataKey="dsa" name="DSA" stroke={CHART_COLORS.primary} strokeWidth={2.5} dot={{ r: 4 }} />
                <Line type="monotone" dataKey="communication" name="Communication" stroke={CHART_COLORS.success} strokeWidth={2} dot={{ r: 3 }} />
                <Line type="monotone" dataKey="projectKnowledge" name="Projects" stroke={CHART_COLORS.warning} strokeWidth={2} dot={{ r: 3 }} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </Card>

        <Card className="lg:col-span-4 space-y-4">
          <h2 className="text-base font-semibold text-[var(--text-primary)]">Category balance</h2>
          <div className="h-72 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <RadarChart data={radarData}>
                <PolarGrid stroke={CHART_COLORS.polarGrid} />
                <PolarAngleAxis dataKey="category" stroke={CHART_COLORS.axisLabel} fontSize={12} />
                <PolarRadiusAxis domain={[0, 10]} stroke={CHART_COLORS.axis} fontSize={10} />
                <Radar dataKey="score" stroke={CHART_COLORS.primary} fill={CHART_COLORS.primary} fillOpacity={0.28} />
                <Tooltip contentStyle={CHART_TOOLTIP_STYLE} />
              </RadarChart>
            </ResponsiveContainer>
          </div>
        </Card>
      </div>

      {progress.byTopic.length > 0 && (
        <Card className="space-y-4">
          <h2 className="text-base font-semibold text-[var(--text-primary)]">Average score by topic</h2>
          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={progress.byTopic} margin={{ top: 8, right: 16, left: -12, bottom: 4 }}>
                <CartesianGrid strokeDasharray="3 3" stroke={CHART_COLORS.grid} />
                <XAxis dataKey="topic" stroke={CHART_COLORS.axis} fontSize={12} />
                <YAxis domain={[0, 10]} stroke={CHART_COLORS.axis} fontSize={12} />
                <Tooltip contentStyle={CHART_TOOLTIP_STYLE} />
                <Bar dataKey="avgOverall" name="Avg overall" fill={CHART_COLORS.primary} radius={[6, 6, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Card>
      )}
    </div>
  );
}
