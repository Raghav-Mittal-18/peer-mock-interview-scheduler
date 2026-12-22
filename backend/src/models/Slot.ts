import mongoose, { Schema } from 'mongoose';
import type { DurationMinutes, Topic } from '../../../shared/types.ts';

export interface ISlot {
  interviewerId: mongoose.Types.ObjectId;
  title: string;
  startTime: Date;
  endTime: Date;
  durationMinutes: DurationMinutes;
  topic: Topic;
  meetingLink: string | null;
  isBooked: boolean;
  activeBookingId: mongoose.Types.ObjectId | null;
}

const slotSchema = new Schema<ISlot>(
  {
    interviewerId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    title: { type: String, required: true, trim: true, minlength: 3, maxlength: 100 },
    startTime: { type: Date, required: true },
    endTime: { type: Date, required: true },
    durationMinutes: { type: Number, required: true, enum: [30, 45, 60, 90] },
    topic: { type: String, required: true, enum: ['DSA', 'System Design', 'HR', 'Frontend'] },
    meetingLink: { type: String, default: null, maxlength: 300 },
    isBooked: { type: Boolean, default: false },
    activeBookingId: { type: Schema.Types.ObjectId, ref: 'Booking', default: null },
  },
  { timestamps: true, versionKey: false },
);

slotSchema.index({ interviewerId: 1, startTime: 1, endTime: 1 });
slotSchema.index({ isBooked: 1, topic: 1, startTime: 1 });
slotSchema.index({ interviewerId: 1, startTime: -1 });

export const SlotModel = mongoose.models.Slot ?? mongoose.model<ISlot>('Slot', slotSchema, 'slots');
