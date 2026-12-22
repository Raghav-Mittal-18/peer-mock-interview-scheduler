export type Role = 'student' | 'interviewer' | 'admin';
export type PublicRole = 'student' | 'interviewer';

export type Topic = 'DSA' | 'System Design' | 'HR' | 'Frontend';
export const TOPICS: readonly Topic[] = ['DSA', 'System Design', 'HR', 'Frontend'] as const;

export type DurationMinutes = 30 | 45 | 60 | 90;
export const DURATIONS: readonly DurationMinutes[] = [30, 45, 60, 90] as const;

export type BookingStatus = 'Pending' | 'Confirmed' | 'Completed' | 'Cancelled';
export const BOOKING_STATUSES: readonly BookingStatus[] = [
  'Pending',
  'Confirmed',
  'Completed',
  'Cancelled',
] as const;

export type NotificationType =
  | 'booking_created'
  | 'booking_confirmed'
  | 'booking_cancelled'
  | 'booking_completed'
  | 'feedback_received'
  | 'reminder';

export interface UserDTO {
  id: string;
  name: string;
  email: string;
  role: Role;
  bio: string;
  avatarUrl: string | null;
  specialties: Topic[];
  isActive: boolean;
  createdAt: string;
}

export interface PublicInterviewerDTO {
  id: string;
  name: string;
  bio: string;
  avatarUrl: string | null;
  specialties: Topic[];
}

export interface SlotDTO {
  id: string;
  interviewerId: string;
  interviewerName: string;
  interviewerAvatarUrl: string | null;
  interviewerSpecialties: Topic[];
  title: string;
  startTime: string;
  endTime: string;
  durationMinutes: DurationMinutes;
  topic: Topic;
  meetingLink: string | null;
  isBooked: boolean;
  activeBookingId: string | null;
  createdAt: string;
}

export interface StatusHistoryEntry {
  status: BookingStatus;
  changedBy: string;
  changedByName: string;
  at: string;
  note?: string;
}

export interface BookingDTO {
  id: string;
  slotId: string;
  slotTitle: string;
  studentId: string;
  studentName: string;
  interviewerId: string;
  interviewerName: string;
  interviewerAvatarUrl: string | null;
  startTime: string;
  endTime: string;
  durationMinutes: DurationMinutes;
  topic: Topic;
  meetingLink: string | null;
  status: BookingStatus;
  notes: string;
  cancellationReason: string | null;
  hasFeedback: boolean;
  statusHistory: StatusHistoryEntry[];
  createdAt: string;
  updatedAt: string;
}

export interface FeedbackScores {
  dsa: number;
  communication: number;
  projectKnowledge: number;
}

export interface FeedbackDTO {
  id: string;
  bookingId: string;
  studentId: string;
  studentName: string;
  interviewerId: string;
  interviewerName: string;
  topic: Topic;
  sessionDate: string;
  scores: FeedbackScores;
  overallScore: number;
  strengths: string;
  improvements: string;
  comments: string;
  createdAt: string;
}

export interface ProgressPointDTO {
  bookingId: string;
  date: string;
  label: string;
  topic: Topic;
  dsa: number;
  communication: number;
  projectKnowledge: number;
  overall: number;
}

export interface ProgressDTO {
  totalSessions: number;
  completedSessions: number;
  upcomingSessions: number;
  feedbackCount: number;
  averages: {
    dsa: number;
    communication: number;
    projectKnowledge: number;
    overall: number;
  };
  trendDelta: number;
  byTopic: Array<{
    topic: Topic;
    count: number;
    avgOverall: number;
  }>;
  timeline: ProgressPointDTO[];
}

export interface NotificationDTO {
  id: string;
  userId: string;
  type: NotificationType;
  title: string;
  message: string;
  bookingId: string | null;
  read: boolean;
  createdAt: string;
}

export interface AdminStatsDTO {
  usersByRole: Record<Role, number>;
  activeUsers: number;
  inactiveUsers: number;
  bookingsByStatus: Record<BookingStatus, number>;
  totalSlots: number;
  openSlots: number;
  completedSessions: number;
  feedbackCount: number;
  averageScores: {
    dsa: number;
    communication: number;
    projectKnowledge: number;
    overall: number;
  };
}

export interface EmailPreviewDTO {
  id: string;
  to: string;
  subject: string;
  text: string;
  kind: 'confirm' | 'cancel' | 'reminder_24h' | 'reminder_1h' | 'feedback';
  sentAt: string;
}

export interface ApiErrorResponse {
  error: string;
  code?: string;
  details?: Array<{ field: string; message: string }>;
}
