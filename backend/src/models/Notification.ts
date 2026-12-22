import mongoose, { Schema } from 'mongoose';
import type { NotificationType } from '../../../shared/types.ts';

export interface INotification {
  userId: mongoose.Types.ObjectId;
  type: NotificationType;
  title: string;
  message: string;
  bookingId: mongoose.Types.ObjectId | null;
  read: boolean;
}

const notificationSchema = new Schema<INotification>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    type: {
      type: String,
      required: true,
      enum: [
        'booking_created',
        'booking_confirmed',
        'booking_cancelled',
        'booking_completed',
        'feedback_received',
        'reminder',
      ],
    },
    title: { type: String, required: true, maxlength: 120 },
    message: { type: String, required: true, maxlength: 500 },
    bookingId: { type: Schema.Types.ObjectId, ref: 'Booking', default: null },
    read: { type: Boolean, default: false },
  },
  { timestamps: true, versionKey: false },
);

notificationSchema.index({ userId: 1, read: 1, createdAt: -1 });

export const NotificationModel =
  mongoose.models.Notification ?? mongoose.model<INotification>('Notification', notificationSchema, 'notifications');

const reminderLogSchema = new Schema(
  {
    bookingId: { type: Schema.Types.ObjectId, ref: 'Booking', required: true },
    kind: { type: String, required: true, enum: ['24h', '1h'] },
    sentAt: { type: Date, default: Date.now },
  },
  { versionKey: false },
);
reminderLogSchema.index({ bookingId: 1, kind: 1 }, { unique: true });

export const ReminderLogModel =
  mongoose.models.ReminderLog ?? mongoose.model('ReminderLog', reminderLogSchema, 'reminderLogs');

const cronLockSchema = new Schema(
  {
    name: { type: String, required: true, unique: true },
    owner: { type: String, required: true },
    lockedUntil: { type: Date, required: true },
  },
  { versionKey: false },
);

export const CronLockModel =
  mongoose.models.CronLock ?? mongoose.model('CronLock', cronLockSchema, 'cronLocks');
