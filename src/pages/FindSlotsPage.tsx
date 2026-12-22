import { useState } from 'react';
import { motion } from 'framer-motion';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '../auth/AuthContext.tsx';
import { ApiError, apiRequest, formatLocalDateTime } from '../api/client.ts';
import { useToast } from '../components/ui/ToastContext.tsx';
import type { PublicInterviewerDTO, SlotDTO, Topic } from '../../shared/types.ts';
import { TOPICS } from '../../shared/types.ts';
import {
  Avatar,
  Button,
  Card,
  EmptyState,
  ErrorState,
  Input,
  Modal,
  MOTION_EASE,
  Select,
  Skeleton,
  Textarea,
} from '../components/ui/primitives.tsx';
import { CalendarPicker, buildUpcomingDays } from '../components/ui/CalendarPicker.tsx';

export function FindSlotsPage() {
  const { user } = useAuth();
  const { notify } = useToast();
  const queryClient = useQueryClient();

  const [topic, setTopic] = useState<string>('');
  const [date, setDate] = useState<string>('');
  const [interviewerId, setInterviewerId] = useState<string>('');
  const [selectedSlot, setSelectedSlot] = useState<SlotDTO | null>(null);
  const [notes, setNotes] = useState('');

  const queryParams = new URLSearchParams();
  if (topic) queryParams.set('topic', topic);
  if (date) queryParams.set('date', date);
  if (interviewerId) queryParams.set('interviewerId', interviewerId);

  const { data: interviewersData } = useQuery({
    queryKey: ['interviewers'],
    queryFn: () => apiRequest<{ interviewers: PublicInterviewerDTO[] }>('/interviewers'),
  });

  const { data: allOpenSlotsData } = useQuery({
    queryKey: ['slots', 'all-open-counts'],
    queryFn: () => apiRequest<{ slots: SlotDTO[] }>('/slots'),
  });

  const { data: slotsData, isLoading, isError, refetch } = useQuery({
    queryKey: ['slots', topic, date, interviewerId],
    queryFn: () =>
      apiRequest<{ slots: SlotDTO[] }>(`/slots${queryParams.toString() ? `?${queryParams.toString()}` : ''}`),
  });

  const bookMutation = useMutation({
    mutationFn: (payload: { slotId: string; notes: string }) =>
      apiRequest('/bookings', {
        method: 'POST',
        body: JSON.stringify(payload),
      }),
    onSuccess: () => {
      notify('Slot booked', 'Your request has been sent to the interviewer for confirmation.', 'success');
      setSelectedSlot(null);
      setNotes('');
      void queryClient.invalidateQueries({ queryKey: ['slots'] });
      void queryClient.invalidateQueries({ queryKey: ['bookings'] });
      void queryClient.invalidateQueries({ queryKey: ['progress'] });
      void queryClient.invalidateQueries({ queryKey: ['notifications'] });
    },
    onError: (err) => {
      notify(
        'Could not book slot',
        err instanceof ApiError ? (err.details?.[0]?.message || err.message) : 'Please choose another available slot.',
        'error',
      );
      void queryClient.invalidateQueries({ queryKey: ['slots'] });
    },
  });

  const slots = slotsData?.slots ?? [];
  const interviewers = interviewersData?.interviewers ?? [];
  const calendarDays = buildUpcomingDays((allOpenSlotsData?.slots ?? []).map((s) => s.startTime), 7);

  return (
    <div className="space-y-6">
      <div className="space-y-1">
        <h1 className="text-2xl sm:text-3xl font-bold text-[var(--text-primary)]">Find open slots</h1>
        <p className="text-sm text-[var(--text-muted)]">
          Times are stored in UTC and displayed in your local timezone.
        </p>
      </div>

      {/* Interactive week-strip calendar picker */}
      <CalendarPicker days={calendarDays} selectedDate={date} onSelectDate={setDate} />

      {/* Filters toolbar */}
      <Card className="grid grid-cols-1 sm:grid-cols-4 gap-4 items-end">
        <Select label="Topic" value={topic} onChange={(e) => setTopic(e.target.value)}>
          <option value="">All topics</option>
          {TOPICS.map((t: Topic) => (
            <option key={t} value={t}>
              {t}
            </option>
          ))}
        </Select>

        <Input
          label="Exact date (UTC)"
          type="date"
          value={date}
          onChange={(e) => setDate(e.target.value)}
        />

        <Select
          label="Interviewer"
          value={interviewerId}
          onChange={(e) => setInterviewerId(e.target.value)}
        >
          <option value="">All interviewers</option>
          {interviewers.map((item) => (
            <option key={item.id} value={item.id}>
              {item.name}
            </option>
          ))}
        </Select>

        <Button
          variant="secondary"
          onClick={() => {
            setTopic('');
            setDate('');
            setInterviewerId('');
          }}
          className="h-[42px]"
        >
          Clear filters
        </Button>
      </Card>

      {isError ? (
        <ErrorState onRetry={() => void refetch()} />
      ) : isLoading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {[1, 2, 3, 4, 5, 6].map((n) => (
            <Skeleton key={n} className="h-44" />
          ))}
        </div>
      ) : slots.length === 0 ? (
        <EmptyState
          title="No open slots match these filters"
          description="Try clearing a filter or check back soon as interviewers publish new sessions."
          action={
            <Button
              variant="secondary"
              onClick={() => {
                setTopic('');
                setDate('');
                setInterviewerId('');
              }}
            >
              Show all open slots
            </Button>
          }
        />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {slots.map((slot, idx) => (
            <motion.div
              key={slot.id}
              initial={{ opacity: 0, y: 14 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.25, delay: Math.min(idx * 0.04, 0.28), ease: MOTION_EASE }}
            >
              <Card className="h-full flex flex-col justify-between gap-5 hover:border-[var(--border-accent)] transition-colors">
                <div className="space-y-4">
                  <div className="flex items-center gap-3">
                    <Avatar src={slot.interviewerAvatarUrl} name={slot.interviewerName} size={44} />
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-[var(--text-primary)] truncate">
                        {slot.interviewerName}
                      </p>
                      <p className="text-xs text-[var(--text-muted)]">
                        {slot.topic} · {slot.durationMinutes} min
                      </p>
                    </div>
                  </div>

                  <div>
                    <h2 className="text-base font-semibold text-[var(--text-primary)] leading-snug">
                      {slot.title}
                    </h2>
                    <p className="mt-1.5 text-xs font-mono tabular-nums text-[var(--text-secondary)]">
                      {formatLocalDateTime(slot.startTime)}
                    </p>
                  </div>
                </div>

                {user?.role === 'student' ? (
                  <Button
                    onClick={() => {
                      setSelectedSlot(slot);
                      setNotes('');
                    }}
                    className="w-full"
                  >
                    Book session
                  </Button>
                ) : (
                  <p className="text-xs text-[var(--text-muted)] text-center py-2 border-t border-[var(--border-subtle)]">
                    Switch to a student account to book
                  </p>
                )}
              </Card>
            </motion.div>
          ))}
        </div>
      )}

      <Modal
        open={Boolean(selectedSlot)}
        onClose={() => {
          setSelectedSlot(null);
          setNotes('');
        }}
        title="Confirm mock interview request"
        description={
          selectedSlot
            ? `${selectedSlot.title} with ${selectedSlot.interviewerName} · ${formatLocalDateTime(selectedSlot.startTime)}`
            : undefined
        }
      >
        <div className="space-y-4">
          <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
            Booking reserves this slot exclusively using an atomic lock. Your interviewer will confirm or cancel,
            and you will receive an immediate real-time notification.
          </p>
          <Textarea
            label="Session goals or focus notes (optional)"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Share topics, target companies, or areas you want feedback on."
            maxLength={500}
          />
          <div className="flex items-center justify-end gap-2 pt-2">
            <Button
              variant="secondary"
              onClick={() => {
                setSelectedSlot(null);
                setNotes('');
              }}
            >
              Cancel
            </Button>
            <Button
              loading={bookMutation.isPending}
              onClick={() => {
                if (selectedSlot) {
                  bookMutation.mutate({ slotId: selectedSlot.id, notes });
                }
              }}
            >
              Confirm booking
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
