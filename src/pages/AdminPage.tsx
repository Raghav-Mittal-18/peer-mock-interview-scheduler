import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { useAuth } from '../auth/AuthContext.tsx';
import { ApiError, apiRequest, formatLocalDateTime } from '../api/client.ts';
import { useToast } from '../components/ui/ToastContext.tsx';
import type { AdminStatsDTO, EmailPreviewDTO, UserDTO } from '../../shared/types.ts';
import {
  AnimatedCounter,
  Button,
  Card,
  EmptyState,
  ErrorState,
  Input,
  Select,
  Skeleton,
  Tabs,
} from '../components/ui/primitives.tsx';
import { CHART_COLORS, CHART_TOOLTIP_STYLE } from '../components/ui/chartTheme.ts';

export function AdminPage() {
  const { user: currentUser } = useAuth();
  const { notify } = useToast();
  const queryClient = useQueryClient();

  const [tab, setTab] = useState<'overview' | 'users' | 'outbox'>('overview');
  const [search, setSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState('');
  const [activeFilter, setActiveFilter] = useState('');

  const {
    data: statsData,
    isLoading: loadingStats,
    isError: statsError,
    refetch: refetchStats,
  } = useQuery({
    queryKey: ['admin', 'stats'],
    queryFn: () => apiRequest<{ stats: AdminStatsDTO }>('/admin/stats'),
  });

  const userParams = new URLSearchParams();
  if (search.trim()) userParams.set('search', search.trim());
  if (roleFilter) userParams.set('role', roleFilter);
  if (activeFilter) userParams.set('isActive', activeFilter);

  const {
    data: usersData,
    isLoading: loadingUsers,
    isError: usersError,
    refetch: refetchUsers,
  } = useQuery({
    queryKey: ['admin', 'users', search, roleFilter, activeFilter],
    queryFn: () =>
      apiRequest<{ users: UserDTO[] }>(`/admin/users${userParams.toString() ? `?${userParams.toString()}` : ''}`),
  });

  const {
    data: outboxData,
    isError: outboxError,
    refetch: refetchOutbox,
  } = useQuery({
    queryKey: ['admin', 'outbox'],
    queryFn: () => apiRequest<{ emails: EmailPreviewDTO[] }>('/emails/outbox'),
    enabled: tab === 'outbox',
  });

  const toggleActiveMutation = useMutation({
    mutationFn: ({ id, isActive }: { id: string; isActive: boolean }) =>
      apiRequest(`/admin/users/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ isActive }),
      }),
    onSuccess: (_, vars) => {
      notify(vars.isActive ? 'User reactivated' : 'User deactivated', undefined, 'success');
      void queryClient.invalidateQueries({ queryKey: ['admin'] });
    },
    onError: (err) => {
      notify(
        'Update failed',
        err instanceof ApiError ? (err.details?.[0]?.message || err.message) : 'Try again.',
        'error',
      );
    },
  });

  const stats = statsData?.stats;
  const users = usersData?.users ?? [];
  const bookingChartData = stats
    ? [
        { status: 'Pending', count: stats.bookingsByStatus.Pending },
        { status: 'Confirmed', count: stats.bookingsByStatus.Confirmed },
        { status: 'Completed', count: stats.bookingsByStatus.Completed },
        { status: 'Cancelled', count: stats.bookingsByStatus.Cancelled },
      ]
    : [];

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div className="space-y-1">
          <h1 className="text-2xl sm:text-3xl font-bold text-[var(--text-primary)]">
            Admin console
          </h1>
          <p className="text-sm text-[var(--text-muted)]">
            Server-protected administration for user moderation, metrics, and dev email preview.
          </p>
        </div>

        <Tabs
          items={[
            { value: 'overview', label: 'Overview' },
            { value: 'users', label: 'Users' },
            { value: 'outbox', label: 'Email outbox' },
          ]}
          active={tab}
          onChange={setTab}
        />
      </div>

      {tab === 'overview' && (
        statsError ? (
          <ErrorState title="Unable to load platform stats" onRetry={() => void refetchStats()} />
        ) : (
          <div className="space-y-6">
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
              <Card>
                <p className="text-xs text-[var(--text-muted)]">Active users</p>
                <p className="mt-2 text-3xl font-bold text-[var(--text-primary)]">
                  {loadingStats ? <Skeleton className="h-8 w-16" /> : <AnimatedCounter value={stats?.activeUsers ?? 0} />}
                </p>
              </Card>
              <Card>
                <p className="text-xs text-[var(--text-muted)]">Open slots</p>
                <p className="mt-2 text-3xl font-bold text-[var(--text-primary)]">
                  {loadingStats ? <Skeleton className="h-8 w-16" /> : <AnimatedCounter value={stats?.openSlots ?? 0} />}
                </p>
              </Card>
              <Card>
                <p className="text-xs text-[var(--text-muted)]">Completed sessions</p>
                <p className="mt-2 text-3xl font-bold text-[var(--text-primary)]">
                  {loadingStats ? <Skeleton className="h-8 w-16" /> : <AnimatedCounter value={stats?.completedSessions ?? 0} />}
                </p>
              </Card>
              <Card>
                <p className="text-xs text-[var(--text-muted)]">Avg rubric score</p>
                <p className="mt-2 text-3xl font-bold text-[var(--accent)]">
                  {loadingStats ? (
                    <Skeleton className="h-8 w-16" />
                  ) : (
                    <AnimatedCounter value={stats?.averageScores.overall ?? 0} decimals={1} suffix="/10" />
                  )}
                </p>
              </Card>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <Card className="space-y-4">
                <h2 className="text-base font-semibold text-[var(--text-primary)]">Bookings by status</h2>
                <div className="h-64 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={bookingChartData} margin={{ top: 8, right: 16, left: -12, bottom: 4 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke={CHART_COLORS.grid} />
                      <XAxis dataKey="status" stroke={CHART_COLORS.axis} fontSize={12} />
                      <YAxis allowDecimals={false} stroke={CHART_COLORS.axis} fontSize={12} />
                      <Tooltip contentStyle={CHART_TOOLTIP_STYLE} />
                      <Bar dataKey="count" fill={CHART_COLORS.primary} radius={[6, 6, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </Card>

              <Card className="space-y-4">
                <h2 className="text-base font-semibold text-[var(--text-primary)]">Users by role</h2>
                <div className="h-64 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart
                      data={
                        stats
                          ? [
                              { role: 'Students', count: stats.usersByRole.student },
                              { role: 'Interviewers', count: stats.usersByRole.interviewer },
                              { role: 'Admins', count: stats.usersByRole.admin },
                            ]
                          : []
                      }
                      margin={{ top: 8, right: 16, left: -12, bottom: 4 }}
                    >
                      <CartesianGrid strokeDasharray="3 3" stroke={CHART_COLORS.grid} />
                      <XAxis dataKey="role" stroke={CHART_COLORS.axis} fontSize={12} />
                      <YAxis allowDecimals={false} stroke={CHART_COLORS.axis} fontSize={12} />
                      <Tooltip contentStyle={CHART_TOOLTIP_STYLE} />
                      <Bar dataKey="count" fill={CHART_COLORS.success} radius={[6, 6, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </Card>
            </div>
          </div>
        )
      )}

      {tab === 'users' && (
        <div className="space-y-4">
          <Card className="grid grid-cols-1 sm:grid-cols-4 gap-4 items-end">
            <Input
              label="Search users"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Name or email"
            />
            <Select label="Role" value={roleFilter} onChange={(e) => setRoleFilter(e.target.value)}>
              <option value="">All roles</option>
              <option value="student">Student</option>
              <option value="interviewer">Interviewer</option>
              <option value="admin">Admin</option>
            </Select>
            <Select label="Account status" value={activeFilter} onChange={(e) => setActiveFilter(e.target.value)}>
              <option value="">All statuses</option>
              <option value="true">Active only</option>
              <option value="false">Deactivated only</option>
            </Select>
            <Button
              variant="secondary"
              onClick={() => {
                setSearch('');
                setRoleFilter('');
                setActiveFilter('');
              }}
              className="h-[42px]"
            >
              Reset
            </Button>
          </Card>

          {usersError ? (
            <ErrorState title="Unable to load users" onRetry={() => void refetchUsers()} />
          ) : loadingUsers ? (
            <Card className="p-6">
              <Skeleton className="h-40" />
            </Card>
          ) : users.length === 0 ? (
            <EmptyState
              title="No matching users"
              description="Adjust your search term, role filter, or account status filter."
            />
          ) : (
            <Card className="p-0 overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-[var(--border-subtle)] text-xs text-[var(--text-muted)]">
                  <tr>
                    <th className="px-5 py-3 font-medium">Name</th>
                    <th className="px-5 py-3 font-medium">Email</th>
                    <th className="px-5 py-3 font-medium">Role</th>
                    <th className="px-5 py-3 font-medium">Status</th>
                    <th className="px-5 py-3 font-medium text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-subtle)]">
                  {users.map((u) => {
                    const isSelf = currentUser?.id === u.id;
                    return (
                      <tr key={u.id} className="hover:bg-[var(--bg-surface-hover)] transition-colors">
                        <td className="px-5 py-3.5 font-medium text-[var(--text-primary)]">{u.name}</td>
                        <td className="px-5 py-3.5 text-xs font-mono text-[var(--text-secondary)]">{u.email}</td>
                        <td className="px-5 py-3.5 text-xs capitalize text-[var(--text-secondary)]">{u.role}</td>
                        <td
                          className="px-5 py-3.5 text-xs font-medium"
                          style={{ color: u.isActive ? 'var(--status-completed)' : 'var(--status-cancelled)' }}
                        >
                          {u.isActive ? 'Active' : 'Deactivated'}
                        </td>
                        <td className="px-5 py-3.5 text-right">
                          {isSelf ? (
                            <span className="text-xs text-[var(--text-muted)]">Current user</span>
                          ) : (
                            <Button
                              size="sm"
                              variant={u.isActive ? 'danger' : 'secondary'}
                              loading={toggleActiveMutation.isPending && toggleActiveMutation.variables?.id === u.id}
                              onClick={() => toggleActiveMutation.mutate({ id: u.id, isActive: !u.isActive })}
                            >
                              {u.isActive ? 'Deactivate' : 'Reactivate'}
                            </Button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </Card>
          )}
        </div>
      )}

      {tab === 'outbox' && (
        outboxError ? (
          <ErrorState title="Unable to load email outbox" onRetry={() => void refetchOutbox()} />
        ) : (
          <div className="space-y-3">
            {(outboxData?.emails ?? []).length === 0 ? (
              <Card>
                <p className="text-sm text-[var(--text-muted)]">
                  No outbound emails logged yet. Confirm, cancel, or submit feedback to preview generated messages.
                </p>
              </Card>
            ) : (
              (outboxData?.emails ?? []).map((mail) => (
                <Card key={mail.id} className="space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--text-muted)]">
                    <span className="font-mono">{mail.to} · {mail.kind}</span>
                    <span className="font-mono tabular-nums">{formatLocalDateTime(mail.sentAt)}</span>
                  </div>
                  <p className="text-sm font-semibold text-[var(--text-primary)]">{mail.subject}</p>
                  <p className="text-xs text-[var(--text-secondary)] whitespace-pre-line">{mail.text}</p>
                </Card>
              ))
            )}
          </div>
        )
      )}
    </div>
  );
}
