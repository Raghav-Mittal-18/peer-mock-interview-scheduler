import mongoose, { Schema } from 'mongoose';
import type { FeedbackScores, Topic } from '../../../shared/types.ts';

export interface IFeedback {
  bookingId: mongoose.Types.ObjectId;
  studentId: mongoose.Types.ObjectId;
  interviewerId: mongoose.Types.ObjectId;
  topic: Topic;
  scores: FeedbackScores;
  overallScore: number;
  strengths: string;
  improvements: string;
  comments: string;
}

const feedbackSchema = new Schema<IFeedback>(
  {
    bookingId: { type: Schema.Types.ObjectId, ref: 'Booking', required: true, unique: true },
    studentId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    interviewerId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    topic: { type: String, required: true, enum: ['DSA', 'System Design', 'HR', 'Frontend'] },
    scores: {
      dsa: { type: Number, required: true, min: 1, max: 10 },
      communication: { type: Number, required: true, min: 1, max: 10 },
      projectKnowledge: { type: Number, required: true, min: 1, max: 10 },
    },
    overallScore: { type: Number, required: true, min: 1, max: 10 },
    strengths: { type: String, required: true, minlength: 10, maxlength: 1500 },
    improvements: { type: String, required: true, minlength: 10, maxlength: 1500 },
    comments: { type: String, default: '', maxlength: 2000 },
  },
  { timestamps: true, versionKey: false },
);

feedbackSchema.index({ studentId: 1, createdAt: -1 });

export const FeedbackModel = mongoose.models.Feedback ?? mongoose.model<IFeedback>('Feedback', feedbackSchema, 'feedback');
