import mongoose from 'mongoose';
import type { Logger } from 'pino';
import { UserModel } from '../models/User.ts';
import { SlotModel } from '../models/Slot.ts';
import { BookingModel } from '../models/Booking.ts';
import { FeedbackModel } from '../models/Feedback.ts';
import { CronLockModel, NotificationModel, ReminderLogModel } from '../models/Notification.ts';

mongoose.set('strictQuery', true);

export async function connectDatabase(
  uri: string,
  logger: Logger,
  serverSelectionTimeoutMs = 10_000,
): Promise<void> {
  await mongoose.connect(uri, {
    autoIndex: true,
    serverSelectionTimeoutMS: serverSelectionTimeoutMs,
  });
  await Promise.all([
    UserModel.syncIndexes(),
    SlotModel.syncIndexes(),
    BookingModel.syncIndexes(),
    FeedbackModel.syncIndexes(),
    NotificationModel.syncIndexes(),
    ReminderLogModel.syncIndexes(),
    CronLockModel.syncIndexes(),
  ]);
  logger.info('MongoDB connected and indexes synchronized');
}

export async function disconnectDatabase(): Promise<void> {
  await mongoose.disconnect();
}
