import { motion } from 'framer-motion';
import { MOTION_EASE } from './primitives.tsx';

export interface CalendarDay {
  isoDate: string;
  weekday: string;
  dayNum: number;
  month: string;
  count: number;
}

export function buildUpcomingDays(slotDates: string[], totalDays = 7): CalendarDay[] {
  const counts = new Map<string, number>();
  for (const iso of slotDates) {
    const dayKey = iso.slice(0, 10);
    counts.set(dayKey, (counts.get(dayKey) ?? 0) + 1);
  }

  const days: CalendarDay[] = [];
  const today = new Date();
  for (let i = 0; i < totalDays; i++) {
    const d = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() + i));
    const isoDate = d.toISOString().slice(0, 10);
    days.push({
      isoDate,
      weekday: d.toLocaleDateString(undefined, { weekday: 'short', timeZone: 'UTC' }),
      dayNum: d.getUTCDate(),
      month: d.toLocaleDateString(undefined, { month: 'short', timeZone: 'UTC' }),
      count: counts.get(isoDate) ?? 0,
    });
  }
  return days;
}

export function CalendarPicker({
  days,
  selectedDate,
  onSelectDate,
}: {
  days: CalendarDay[];
  selectedDate: string;
  onSelectDate: (isoDate: string) => void;
}) {
  return (
    <div className="flex items-center gap-2 overflow-x-auto pb-1" role="group" aria-label="Filter slots by date">
      <button
        type="button"
        onClick={() => onSelectDate('')}
        className={`relative px-4 py-3 rounded-[var(--radius-md)] border text-left shrink-0 transition-colors cursor-pointer ${
          selectedDate === ''
            ? 'border-[var(--border-accent)] bg-[var(--accent-muted)] text-[var(--text-primary)]'
            : 'border-[var(--border-subtle)] bg-[var(--bg-input)] text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)]'
        }`}
      >
        <span className="block text-[11px] font-medium text-[var(--text-muted)]">Schedule</span>
        <span className="mt-1 block text-sm font-semibold whitespace-nowrap">All dates</span>
      </button>

      {days.map((day) => {
        const active = selectedDate === day.isoDate;
        return (
          <motion.button
            key={day.isoDate}
            type="button"
            whileTap={{ scale: 0.97 }}
            transition={{ duration: 0.14, ease: MOTION_EASE }}
            onClick={() => onSelectDate(active ? '' : day.isoDate)}
            className={`relative min-w-[82px] px-3.5 py-2.5 rounded-[var(--radius-md)] border text-center shrink-0 transition-colors cursor-pointer ${
              active
                ? 'border-[var(--border-accent)] bg-[var(--accent-muted)] text-[var(--text-primary)]'
                : 'border-[var(--border-subtle)] bg-[var(--bg-input)] text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)]'
            }`}
          >
            <span className="block text-[11px] text-[var(--text-muted)]">{day.weekday}</span>
            <span className="block text-base font-bold font-mono tabular-nums text-[var(--text-primary)] leading-tight">
              {day.dayNum}
            </span>
            <span className="block text-[11px] text-[var(--text-muted)]">
              {day.month} ·{' '}
              <span className="font-mono tabular-nums" style={{ color: day.count > 0 ? 'var(--accent)' : undefined }}>
                {day.count}
              </span>
            </span>
          </motion.button>
        );
      })}
    </div>
  );
}
