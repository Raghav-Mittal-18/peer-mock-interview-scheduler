import crypto from 'node:crypto';
import cron from 'node-cron';
import type { Logger } from 'pino';
import { BookingModel } from '../models/Booking.ts';
import { UserModel } from '../models/User.ts';
import { CronLockModel, NotificationModel, ReminderLogModel } from '../models/Notification.ts';
import type { BackendEmailService } from '../utils/email.ts';
import { serializeNotification, type LeanNotification } from '../utils/dto.ts';

const LOCK_NAME = 'peerprep-reminder-cron';

function isDuplicateKeyError(err: unknown): boolean {
  return typeof err === 'object' && err !== null && 'code' in err && (err as { code?: number }).code === 11000;
}

export async function runMongoReminderSweep(params: {
  emailService: BackendEmailService;
  logger: Logger;
  emitNotification?: (userId: string, payload: unknown) => void;
}): Promise<{ sent24h: number; sent1h: number; skippedLocked: boolean }> {
  const owner = crypto.randomUUID();
  const now = new Date();
  const lockedUntil = new Date(now.getTime() + 50_000);

  // Distributed lock via MongoDB atomic upsert preventing duplicate execution across restarts/replicas
  let lock: { owner: string } | null = null;
  try {
    lock = await CronLockModel.findOneAndUpdate(
      { name: LOCK_NAME, $or: [{ lockedUntil: { $lt: now } }, { owner }] },
      { $set: { owner, lockedUntil } },
      { upsert: true, new: true },
    ).lean();
  } catch (err) {
    if (!isDuplicateKeyError(err)) {
      params.logger.error({ err: err instanceof Error ? err.message : 'Lock error' }, 'Failed to acquire reminder cron lock');
    }
    return { sent24h: 0, sent1h: 0, skippedLocked: true };
  }

  if (!lock || lock.owner !== owner) {
    return { sent24h: 0, sent1h: 0, skippedLocked: true };
  }

  let sent24h = 0;
  let sent1h = 0;

  try {
    for (const kind of ['24h', '1h'] as const) {
      const maxTime = new Date(now.getTime() + (kind === '24h' ? 24 * 3600_000 : 3600_000));
      const minTime = new Date(now.getTime() + (kind === '24h' ? 3600_000 : 0));

      const bookings = await BookingModel.find({
        status: 'Confirmed',
        startTime: { $gt: minTime, $lte: maxTime },
      }).lean();

      for (const b of bookings) {
        try {
          // Unique compound index { bookingId: 1, kind: 1 } guarantees idempotency
          await ReminderLogModel.create({ bookingId: b._id, kind, sentAt: new Date() });
        } catch (err) {
          if (isDuplicateKeyError(err)) {
            continue;
          }
          params.logger.error(
            { err: err instanceof Error ? err.message : 'Reminder log error', bookingId: String(b._id) },
            'Failed to claim reminder idempotency log',
          );
          continue;
        }

        const stampField = kind === '24h' ? 'remindersSent.twentyFourHour' : 'remindersSent.oneHour';
        await BookingModel.updateOne({ _id: b._id }, { $set: { [stampField]: new Date() } });

        const [student, interviewer] = await Promise.all([
          UserModel.findById(b.studentId).select('name email').lean(),
          UserModel.findById(b.interviewerId).select('name email').lean(),
        ]);

        const label = kind === '24h' ? '24 hours' : '1 hour';
        const when = b.startTime.toUTCString();

        for (const recipient of [student, interviewer]) {
          if (!recipient) continue;
          await params.emailService.send(
            recipient.email,
            `Reminder: ${b.topic} interview in under ${label}`,
            `Hi ${recipient.name},\n\nYour confirmed ${b.topic} mock interview starts at ${when}.`,
            kind === '24h' ? 'reminder_24h' : 'reminder_1h',
          );
          const notif = await NotificationModel.create({
            userId: recipient._id,
            type: 'reminder',
            title: `Interview in < ${label}`,
            message: `${b.topic} session starts at ${when}.`,
            bookingId: b._id,
          });
          params.emitNotification?.(String(recipient._id), serializeNotification(notif.toObject() as unknown as LeanNotification));
        }

        if (kind === '24h') sent24h += 1;
        else sent1h += 1;
      }
    }
  } finally {
    await CronLockModel.deleteOne({ name: LOCK_NAME, owner });
  }

  return { sent24h, sent1h, skippedLocked: false };
}

export function startMongoReminderCron(params: {
  emailService: BackendEmailService;
  logger: Logger;
  emitNotification?: (userId: string, payload: unknown) => void;
}) {
  return cron.schedule('*/5 * * * *', () => {
    void runMongoReminderSweep(params);
  });
}
