import mongoose, { Schema } from 'mongoose';
import type { Role, Topic } from '../../../shared/types.ts';

mongoose.set('strictQuery', true);

export interface IRefreshTokenEntry {
  hash: string;
  family: string;
  expiresAt: Date;
  createdAt: Date;
}

export interface IUser {
  name: string;
  email: string;
  passwordHash: string;
  role: Role;
  bio: string;
  avatarUrl: string | null;
  specialties: Topic[];
  isActive: boolean;
  failedLoginAttempts: number;
  lockUntil: Date | null;
  tokenVersion: number;
  refreshTokenHashes: IRefreshTokenEntry[];
}

const userSchema = new Schema<IUser>(
  {
    name: { type: String, required: true, trim: true, minlength: 2, maxlength: 80 },
    email: { type: String, required: true, unique: true, lowercase: true, trim: true, maxlength: 160 },
    passwordHash: { type: String, required: true, select: false },
    role: { type: String, required: true, enum: ['student', 'interviewer', 'admin'], default: 'student' },
    bio: { type: String, default: '', maxlength: 400 },
    avatarUrl: { type: String, default: null, maxlength: 300 },
    specialties: { type: [String], enum: ['DSA', 'System Design', 'HR', 'Frontend'], default: [] },
    isActive: { type: Boolean, default: true },
    failedLoginAttempts: { type: Number, default: 0 },
    lockUntil: { type: Date, default: null },
    tokenVersion: { type: Number, default: 0 },
    refreshTokenHashes: {
      type: [
        {
          hash: { type: String, required: true },
          family: { type: String, required: true },
          expiresAt: { type: Date, required: true },
          createdAt: { type: Date, default: Date.now },
        },
      ],
      select: false,
      default: [],
    },
  },
  { timestamps: true, versionKey: false },
);

userSchema.index({ role: 1, isActive: 1 });

export const UserModel = mongoose.models.User ?? mongoose.model<IUser>('User', userSchema, 'users');
