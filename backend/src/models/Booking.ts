import mongoose, { Schema } from 'mongoose';
import type { BookingStatus, DurationMinutes, Topic } from '../../../shared/types.ts';

export interface IBooking {
  slotId: mongoose.Types.ObjectId;
  studentId: mongoose.Types.ObjectId;
  interviewerId: mongoose.Types.ObjectId;
  status: BookingStatus;
  startTime: Date;
  endTime: Date;
  durationMinutes: DurationMinutes;
  topic: Topic;
  notes: string;
  cancellationReason: string | null;
  remindersSent: { twentyFourHour: Date | null; oneHour: Date | null };
  statusHistory: Array<{
    status: BookingStatus;
    changedBy: mongoose.Types.ObjectId;
    at: Date;
    note?: string;
  }>;
}

const bookingSchema = new Schema<IBooking>(
  {
    slotId: { type: Schema.Types.ObjectId, ref: 'Slot', required: true },
    studentId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    interviewerId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    status: {
      type: String,
      required: true,
      enum: ['Pending', 'Confirmed', 'Completed', 'Cancelled'],
      default: 'Pending',
    },
    startTime: { type: Date, required: true },
    endTime: { type: Date, required: true },
    durationMinutes: { type: Number, required: true, enum: [30, 45, 60, 90] },
    topic: { type: String, required: true, enum: ['DSA', 'System Design', 'HR', 'Frontend'] },
    notes: { type: String, default: '', maxlength: 500 },
    cancellationReason: { type: String, default: null, maxlength: 300 },
    remindersSent: {
      twentyFourHour: { type: Date, default: null },
      oneHour: { type: Date, default: null },
    },
    statusHistory: [
      {
        status: { type: String, required: true, enum: ['Pending', 'Confirmed', 'Completed', 'Cancelled'] },
        changedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
        at: { type: Date, default: Date.now },
        note: { type: String, maxlength: 300 },
      },
    ],
  },
  { timestamps: true, versionKey: false },
);

// Critical DB-layer double-booking guarantee: only ONE active booking per slotId
bookingSchema.index(
  { slotId: 1 },
  {
    unique: true,
    partialFilterExpression: { status: { $in: ['Pending', 'Confirmed', 'Completed'] } },
  },
);
bookingSchema.index({ studentId: 1, status: 1, startTime: -1 });
bookingSchema.index({ interviewerId: 1, status: 1, startTime: -1 });
bookingSchema.index({ status: 1, startTime: 1 });

export const BookingModel = mongoose.models.Booking ?? mongoose.model<IBooking>('Booking', bookingSchema, 'bookings');
