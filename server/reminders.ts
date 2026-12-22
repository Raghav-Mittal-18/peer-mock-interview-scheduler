import crypto from 'node:crypto';
import cron from 'node-cron';
import type { ScheduledTask } from 'node-cron';
import type { PeerPrepStore } from './store.ts';
import type { EmailService } from './email.ts';
import type { Logger } from './logger.ts';
import type { NotificationDTO } from '../shared/types.ts';

export type EmitNotificationFn = (userId: string, notification: NotificationDTO) => void;

export interface ReminderRunResult {
  sent24h: number;
  sent1h: number;
  skippedLocked: boolean;
}

const LOCK_NAME = 'interview-reminders';
const LOCK_TTL_MS = 50_000;

export async function runReminderSweep(params: {
  store: PeerPrepStore;
  emailService: EmailService;
  logger: Logger;
  emitNotification?: EmitNotificationFn;
  nowMs?: number;
}): Promise<ReminderRunResult> {
  const owner = crypto.randomUUID();
  if (!params.store.acquireCronLock(LOCK_NAME, owner, LOCK_TTL_MS)) {
    return { sent24h: 0, sent1h: 0, skippedLocked: true };
  }

  let sent24h = 0;
  let sent1h = 0;

  try {
    for (const kind of ['24h', '1h'] as const) {
      const due = params.store.listConfirmedBookingsDueForReminder(kind, params.nowMs);
      for (const booking of due) {
        // Idempotent claim before sending so restarts or overlapping ticks never double-send
        const claimed = params.store.markReminderSentIdempotent(booking.id, kind);
        if (!claimed) continue;

        const student = params.store.findUserById(booking.studentId);
        const interviewer = params.store.findUserById(booking.interviewerId);
        const windowLabel = kind === '24h' ? '24 hours' : '1 hour';
        const formattedTime = new Date(booking.startTime).toUTCString();
        const subject = `Reminder: ${booking.topic} mock interview in under ${windowLabel}`;
        const body = `Your confirmed ${booking.topic} mock interview starts at ${formattedTime}.`;

        if (student) {
          await params.emailService.send({
            to: student.email,
            subject,
            text: `Hi ${student.name},\n\n${body}\nInterviewer: ${interviewer?.name ?? 'Peer Interviewer'}\n`,
            kind: kind === '24h' ? 'reminder_24h' : 'reminder_1h',
          });
          const notif = params.store.createNotification({
            userId: student.id,
            type: 'reminder',
            title: `Interview in < ${windowLabel}`,
            message: `${booking.topic} session with ${interviewer?.name ?? 'your interviewer'} starts soon.`,
            bookingId: booking.id,
          });
          params.emitNotification?.(student.id, notif);
        }

        if (interviewer) {
          await params.emailService.send({
            to: interviewer.email,
            subject,
            text: `Hi ${interviewer.name},\n\n${body}\nStudent: ${student?.name ?? 'Student'}\n`,
            kind: kind === '24h' ? 'reminder_24h' : 'reminder_1h',
          });
          const notif = params.store.createNotification({
            userId: interviewer.id,
            type: 'reminder',
            title: `Session in < ${windowLabel}`,
            message: `${booking.topic} interview with ${student?.name ?? 'a student'} starts soon.`,
            bookingId: booking.id,
          });
          params.emitNotification?.(interviewer.id, notif);
        }

        if (kind === '24h') sent24h += 1;
        else sent1h += 1;
      }
    }
  } catch (err) {
    params.logger.error({ err: err instanceof Error ? err.message : 'Cron error' }, 'Reminder sweep failed');
  } finally {
    params.store.releaseCronLock(LOCK_NAME, owner);
  }

  return { sent24h, sent1h, skippedLocked: false };
}

export function startReminderCron(params: {
  store: PeerPrepStore;
  emailService: EmailService;
  logger: Logger;
  emitNotification?: EmitNotificationFn;
}): ScheduledTask {
  return cron.schedule('*/5 * * * *', () => {
    void runReminderSweep(params);
  });
}
