import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Pencil, Plus, Trash2 } from 'lucide-react';
import { ApiError, apiRequest, formatLocalDateTime } from '../api/client.ts';
import { useToast } from '../components/ui/ToastContext.tsx';
import type { BookingDTO, DurationMinutes, SlotDTO, Topic } from '../../shared/types.ts';
import { DURATIONS, TOPICS } from '../../shared/types.ts';
import {
  Button,
  Card,
  EmptyState,
  ErrorState,
  Input,
  Modal,
  Select,
  Skeleton,
  StatusBadge,
  Textarea,
} from '../components/ui/primitives.tsx';

function defaultFutureInputValue(): string {
  const d = new Date(Date.now() + 24 * 3600_000);
  d.setMinutes(0, 0, 0);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:00`;
}

export function InterviewerDashboardPage() {
  const { notify } = useToast();
  const queryClient = useQueryClient();

  const [slotModalOpen, setSlotModalOpen] = useState(false);
  const [editingSlotId, setEditingSlotId] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const [topic, setTopic] = useState<Topic>('DSA');
  const [startLocal, setStartLocal] = useState(defaultFutureInputValue);
  const [durationMinutes, setDurationMinutes] = useState<DurationMinutes>(45);
  const [meetingLink, setMeetingLink] = useState('');

  const [cancelTarget, setCancelTarget] = useState<BookingDTO | null>(null);
  const [cancelReason, setCancelReason] = useState('');

  const [feedbackBooking, setFeedbackBooking] = useState<BookingDTO | null>(null);
  const [dsaScore, setDsaScore] = useState(7);
  const [commScore, setCommScore] = useState(8);
  const [projScore, setProjScore] = useState(7);
  const [strengths, setStrengths] = useState('');
  const [improvements, setImprovements] = useState('');
  const [comments, setComments] = useState('');

  const {
    data: slotsData,
    isLoading: loadingSlots,
    isError: slotsError,
    refetch: refetchSlots,
  } = useQuery({
    queryKey: ['slots', 'mine'],
    queryFn: () => apiRequest<{ slots: SlotDTO[] }>('/slots/mine'),
  });

  const {
    data: bookingsData,
    isLoading: loadingBookings,
    isError: bookingsError,
    refetch: refetchBookings,
  } = useQuery({
    queryKey: ['bookings', 'mine'],
    queryFn: () => apiRequest<{ bookings: BookingDTO[] }>('/bookings/mine'),
  });

  const saveSlotMutation = useMutation({
    mutationFn: (parsedIsoStart: string) => {
      const payload = {
        title,
        topic,
        durationMinutes,
        startTime: parsedIsoStart,
        meetingLink: meetingLink.trim() || null,
      };
      if (editingSlotId) {
        return apiRequest(`/slots/${editingSlotId}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
      }
      return apiRequest('/slots', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
    },
    onSuccess: () => {
      notify(editingSlotId ? 'Slot updated' : 'Slot published', 'Changes are live for students.', 'success');
      setSlotModalOpen(false);
      setEditingSlotId(null);
      setTitle('');
      setMeetingLink('');
      void queryClient.invalidateQueries({ queryKey: ['slots'] });
    },
    onError: (err) => {
      notify(
        'Could not save slot',
        err instanceof ApiError ? (err.details?.[0]?.message || err.message) : 'Check slot time.',
        'error',
      );
    },
  });

  const deleteSlotMutation = useMutation({
    mutationFn: (id: string) => apiRequest(`/slots/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      notify('Slot deleted', undefined, 'success');
      void queryClient.invalidateQueries({ queryKey: ['slots'] });
    },
    onError: (err) => {
      notify('Cannot delete slot', err instanceof ApiError ? err.message : 'Try again.', 'error');
    },
  });

  const transitionMutation = useMutation({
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
    },
    onError: (err) => {
      notify(
        'Transition rejected',
        err instanceof ApiError ? (err.details?.[0]?.message || err.message) : 'Try again.',
        'error',
      );
    },
  });

  const submitFeedbackMutation = useMutation({
    mutationFn: () =>
      apiRequest(`/bookings/${feedbackBooking!.id}/feedback`, {
        method: 'POST',
        body: JSON.stringify({
          scores: {
            dsa: dsaScore,
            communication: commScore,
            projectKnowledge: projScore,
          },
          strengths,
          improvements,
          comments,
        }),
      }),
    onSuccess: () => {
      notify('Feedback submitted', 'The student has been notified.', 'success');
      setFeedbackBooking(null);
      setStrengths('');
      setImprovements('');
      setComments('');
      void queryClient.invalidateQueries({ queryKey: ['bookings'] });
    },
    onError: (err) => {
      notify(
        'Submission failed',
        err instanceof ApiError ? (err.details?.[0]?.message || err.message) : 'Check fields.',
        'error',
      );
    },
  });

  const slots = slotsData?.slots ?? [];
  const bookings = bookingsData?.bookings ?? [];

  const openNewSlotModal = () => {
    setEditingSlotId(null);
    setTitle('');
    setTopic('DSA');
    setStartLocal(defaultFutureInputValue());
    setDurationMinutes(45);
    setMeetingLink('');
    setSlotModalOpen(true);
  };

  const openEditSlotModal = (slot: SlotDTO) => {
    const d = new Date(slot.startTime);
    const pad = (n: number) => String(n).padStart(2, '0');
    const localVal = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
    setEditingSlotId(slot.id);
    setTitle(slot.title);
    setTopic(slot.topic);
    setStartLocal(localVal);
    setDurationMinutes(slot.durationMinutes);
    setMeetingLink(slot.meetingLink ?? '');
    setSlotModalOpen(true);
  };

  const openFeedbackModal = (booking: BookingDTO) => {
    setFeedbackBooking(booking);
    setDsaScore(7);
    setCommScore(8);
    setProjScore(7);
    setStrengths('');
    setImprovements('');
    setComments('');
  };

  const handleSaveSlot = (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = new Date(startLocal);
    if (!startLocal || Number.isNaN(parsed.getTime())) {
      notify('Invalid date', 'Please enter a valid future start date and time.', 'error');
      return;
    }
    saveSlotMutation.mutate(parsed.toISOString());
  };

  const handleSubmitFeedback = (e: React.FormEvent) => {
    e.preventDefault();
    submitFeedbackMutation.mutate();
  };

  return (
    <div className="space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div className="space-y-1">
          <h1 className="text-2xl sm:text-3xl font-bold text-[var(--text-primary)]">
            Interviewer dashboard
          </h1>
          <p className="text-sm text-[var(--text-muted)]">
            Publish conflict-free availability, confirm requests, and deliver structured feedback.
          </p>
        </div>
        <Button onClick={openNewSlotModal}>
          <Plus className="h-4 w-4" />
          New slot
        </Button>
      </div>

      {/* Bookings inbox */}
      <section className="space-y-4">
        <h2 className="text-lg font-semibold text-[var(--text-primary)]">Bookings inbox</h2>
        {bookingsError ? (
          <ErrorState title="Unable to load bookings" onRetry={() => void refetchBookings()} />
        ) : loadingBookings ? (
          <Skeleton className="h-32" />
        ) : bookings.length === 0 ? (
          <EmptyState
            title="No bookings yet"
            description="When students reserve your published slots, requests will appear here."
          />
        ) : (
          <div className="space-y-3">
            {bookings.map((b) => (
              <Card key={b.id} className="flex flex-col md:flex-row md:items-center justify-between gap-4">
                <div className="space-y-1 min-w-0">
                  <div className="flex items-center gap-3 flex-wrap">
                    <h3 className="text-sm font-semibold text-[var(--text-primary)]">{b.slotTitle}</h3>
                    <StatusBadge status={b.status} />
                  </div>
                  <p className="text-xs text-[var(--text-muted)]">
                    Student: {b.studentName} · {b.topic} · {b.durationMinutes} min
                  </p>
                  <p className="text-xs font-mono tabular-nums text-[var(--text-secondary)]">
                    {formatLocalDateTime(b.startTime)}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {b.status === 'Pending' && (
                    <>
                      <Button
                        size="sm"
                        loading={
                          transitionMutation.isPending &&
                          transitionMutation.variables?.id === b.id &&
                          transitionMutation.variables?.action === 'confirm'
                        }
                        onClick={() => transitionMutation.mutate({ id: b.id, action: 'confirm' })}
                      >
                        Confirm
                      </Button>
                      <Button
                        variant="danger"
                        size="sm"
                        onClick={() => {
                          setCancelTarget(b);
                          setCancelReason('');
                        }}
                      >
                        Cancel
                      </Button>
                    </>
                  )}
                  {b.status === 'Confirmed' && (
                    <>
                      <Button
                        size="sm"
                        loading={
                          transitionMutation.isPending &&
                          transitionMutation.variables?.id === b.id &&
                          transitionMutation.variables?.action === 'complete'
                        }
                        onClick={() => transitionMutation.mutate({ id: b.id, action: 'complete' })}
                      >
                        Mark completed
                      </Button>
                      <Button
                        variant="danger"
                        size="sm"
                        onClick={() => {
                          setCancelTarget(b);
                          setCancelReason('');
                        }}
                      >
                        Cancel
                      </Button>
                    </>
                  )}
                  {b.status === 'Completed' && !b.hasFeedback && (
                    <Button size="sm" onClick={() => openFeedbackModal(b)}>
                      Write feedback
                    </Button>
                  )}
                  {b.status === 'Completed' && b.hasFeedback && (
                    <Link to={`/bookings/${b.id}/feedback`}>
                      <Button variant="secondary" size="sm">
                        View feedback
                      </Button>
                    </Link>
                  )}
                </div>
              </Card>
            ))}
          </div>
        )}
      </section>

      {/* Published slots table */}
      <section className="space-y-4">
        <h2 className="text-lg font-semibold text-[var(--text-primary)]">My published slots</h2>
        {slotsError ? (
          <ErrorState title="Unable to load published slots" onRetry={() => void refetchSlots()} />
        ) : loadingSlots ? (
          <Skeleton className="h-40" />
        ) : slots.length === 0 ? (
          <EmptyState
            title="No slots created yet"
            description="Create your first interview slot so students can book time with you."
            action={<Button onClick={openNewSlotModal}>Create first slot</Button>}
          />
        ) : (
          <Card className="p-0 overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-[var(--border-subtle)] text-xs text-[var(--text-muted)]">
                <tr>
                  <th className="px-5 py-3 font-medium">Title</th>
                  <th className="px-5 py-3 font-medium">Topic</th>
                  <th className="px-5 py-3 font-medium">Start time</th>
                  <th className="px-5 py-3 font-medium">Duration</th>
                  <th className="px-5 py-3 font-medium">Availability</th>
                  <th className="px-5 py-3 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-subtle)]">
                {slots.map((slot) => (
                  <tr key={slot.id} className="hover:bg-[var(--bg-surface-hover)] transition-colors">
                    <td className="px-5 py-3.5 font-medium text-[var(--text-primary)]">{slot.title}</td>
                    <td className="px-5 py-3.5 text-xs text-[var(--text-secondary)]">{slot.topic}</td>
                    <td className="px-5 py-3.5 text-xs font-mono tabular-nums text-[var(--text-secondary)] whitespace-nowrap">
                      {formatLocalDateTime(slot.startTime)}
                    </td>
                    <td className="px-5 py-3.5 text-xs font-mono tabular-nums text-[var(--text-secondary)]">
                      {slot.durationMinutes} min
                    </td>
                    <td className="px-5 py-3.5 text-xs text-[var(--text-secondary)]">
                      {slot.isBooked ? 'Booked' : 'Open'}
                    </td>
                    <td className="px-5 py-3.5 text-right">
                      {!slot.isBooked && (
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            aria-label={`Edit ${slot.title}`}
                            onClick={() => openEditSlotModal(slot)}
                            className="p-1.5 rounded-[var(--radius-sm)] text-[var(--text-muted)] hover:text-[var(--accent)] hover:bg-[var(--accent-muted)] transition-colors cursor-pointer"
                          >
                            <Pencil className="h-4 w-4" />
                          </button>
                          <button
                            type="button"
                            aria-label={`Delete ${slot.title}`}
                            onClick={() => deleteSlotMutation.mutate(slot.id)}
                            className="p-1.5 rounded-[var(--radius-sm)] text-[var(--text-muted)] hover:text-[var(--status-cancelled)] hover:bg-[var(--status-cancelled-bg)] transition-colors cursor-pointer"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
        )}
      </section>

      <Modal
        open={slotModalOpen}
        onClose={() => setSlotModalOpen(false)}
        title={editingSlotId ? 'Edit interview slot' : 'Create interview slot'}
        description="Overlapping slots for your schedule are automatically rejected."
      >
        <form onSubmit={handleSaveSlot} className="space-y-4">
          <Input
            label="Session title"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Graphs & Shortest Path Practice"
            required
            minLength={3}
            maxLength={100}
          />
          <div className="grid grid-cols-2 gap-3">
            <Select label="Topic" value={topic} onChange={(e) => setTopic(e.target.value as Topic)}>
              {TOPICS.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </Select>
            <Select
              label="Duration"
              value={String(durationMinutes)}
              onChange={(e) => setDurationMinutes(Number(e.target.value) as DurationMinutes)}
            >
              {DURATIONS.map((d) => (
                <option key={d} value={String(d)}>
                  {d} minutes
                </option>
              ))}
            </Select>
          </div>
          <Input
            label="Start date & time (local)"
            type="datetime-local"
            value={startLocal}
            onChange={(e) => setStartLocal(e.target.value)}
            required
          />
          <Input
            label="Meeting link (optional https:// URL)"
            type="url"
            value={meetingLink}
            onChange={(e) => setMeetingLink(e.target.value)}
            placeholder="https://meet.jit.si/peerprep-room"
          />
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="secondary" onClick={() => setSlotModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={saveSlotMutation.isPending}>
              {editingSlotId ? 'Save changes' : 'Publish slot'}
            </Button>
          </div>
        </form>
      </Modal>

      <Modal
        open={Boolean(cancelTarget)}
        onClose={() => setCancelTarget(null)}
        title="Cancel this booking?"
        description={
          cancelTarget
            ? `Cancelling "${cancelTarget.slotTitle}" notifies ${cancelTarget.studentName} and releases the slot.`
            : undefined
        }
      >
        <div className="space-y-4">
          <Textarea
            label="Reason (optional)"
            value={cancelReason}
            onChange={(e) => setCancelReason(e.target.value)}
            placeholder="Share a quick reason so the student can reschedule."
            maxLength={300}
          />
          <div className="flex items-center justify-end gap-2">
            <Button variant="secondary" onClick={() => setCancelTarget(null)}>
              Keep booking
            </Button>
            <Button
              variant="danger"
              loading={transitionMutation.isPending}
              onClick={() => {
                if (cancelTarget) {
                  transitionMutation.mutate({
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

      <Modal
        open={Boolean(feedbackBooking)}
        onClose={() => setFeedbackBooking(null)}
        title="Submit interview feedback"
        description={
          feedbackBooking
            ? `${feedbackBooking.slotTitle} · ${feedbackBooking.studentName}`
            : undefined
        }
      >
        <form onSubmit={handleSubmitFeedback} className="space-y-4">
          <div className="flex items-center justify-between rounded-[var(--radius-sm)] bg-[var(--bg-input)] border border-[var(--border-subtle)] px-3.5 py-2.5 text-xs">
            <span className="text-[var(--text-secondary)]">Calculated overall score</span>
            <span className="font-mono tabular-nums text-sm font-bold text-[var(--accent)]">
              {((dsaScore + commScore + projScore) / 3).toFixed(1)}/10
            </span>
          </div>
          {[
            { label: 'DSA & problem solving', value: dsaScore, set: setDsaScore },
            { label: 'Communication', value: commScore, set: setCommScore },
            { label: 'Project knowledge', value: projScore, set: setProjScore },
          ].map((slider) => (
            <div key={slider.label} className="space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium text-[var(--text-secondary)]">{slider.label}</span>
                <span className="font-mono tabular-nums font-semibold text-[var(--accent)]">
                  {slider.value}/10
                </span>
              </div>
              <input
                type="range"
                min={1}
                max={10}
                value={slider.value}
                onChange={(e) => slider.set(Number(e.target.value))}
                className="score-slider"
              />
            </div>
          ))}

          <Textarea
            label="Strengths"
            value={strengths}
            onChange={(e) => setStrengths(e.target.value)}
            placeholder="Describe what went well (min 10 characters)..."
            required
            minLength={10}
            maxLength={1500}
          />
          <Textarea
            label="Areas to improve"
            value={improvements}
            onChange={(e) => setImprovements(e.target.value)}
            placeholder="Suggest concrete next steps (min 10 characters)..."
            required
            minLength={10}
            maxLength={1500}
          />
          <Textarea
            label="Additional comments (optional)"
            value={comments}
            onChange={(e) => setComments(e.target.value)}
            maxLength={2000}
          />

          <div className="flex justify-end gap-2 pt-2">
            <Button variant="secondary" onClick={() => setFeedbackBooking(null)}>
              Cancel
            </Button>
            <Button type="submit" loading={submitFeedbackMutation.isPending}>
              Submit feedback
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
