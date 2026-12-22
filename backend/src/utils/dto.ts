import type {
  BookingDTO,
  DurationMinutes,
  FeedbackDTO,
  NotificationDTO,
  PublicInterviewerDTO,
  Role,
  SlotDTO,
  StatusHistoryEntry,
  Topic,
  UserDTO,
} from '../../../shared/types.ts';

export interface LeanUser {
  _id: unknown;
  name: string;
  email: string;
  role: Role;
  bio?: string;
  avatarUrl?: string | null;
  specialties?: Topic[];
  isActive: boolean;
  createdAt?: Date | string;
}

export interface LeanSlot {
  _id: unknown;
  interviewerId: unknown;
  title: string;
  startTime: Date | string;
  endTime: Date | string;
  durationMinutes: DurationMinutes;
  topic: Topic;
  meetingLink?: string | null;
  isBooked: boolean;
  activeBookingId?: unknown | null;
  createdAt?: Date | string;
}

export interface LeanBooking {
  _id: unknown;
  slotId: unknown;
  studentId: unknown;
  interviewerId: unknown;
  status: BookingDTO['status'];
  startTime: Date | string;
  endTime: Date | string;
  durationMinutes: DurationMinutes;
  topic: Topic;
  notes?: string;
  cancellationReason?: string | null;
  statusHistory?: Array<{
    status: BookingDTO['status'];
    changedBy: unknown;
    at: Date | string;
    note?: string;
  }>;
  createdAt?: Date | string;
  updatedAt?: Date | string;
}

export interface LeanFeedback {
  _id: unknown;
  bookingId: unknown;
  studentId: unknown;
  interviewerId: unknown;
  topic: Topic;
  scores: {
    dsa: number;
    communication: number;
    projectKnowledge: number;
  };
  overallScore: number;
  strengths: string;
  improvements: string;
  comments?: string;
  createdAt?: Date | string;
}

export interface LeanNotification {
  _id: unknown;
  userId: unknown;
  type: NotificationDTO['type'];
  title: string;
  message: string;
  bookingId?: unknown | null;
  read: boolean;
  createdAt?: Date | string;
}

function toIso(value?: Date | string): string {
  if (!value) return new Date().toISOString();
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

export function serializeUser(user: LeanUser): UserDTO {
  return {
    id: String(user._id),
    name: user.name,
    email: user.email,
    role: user.role,
    bio: user.bio ?? '',
    avatarUrl: user.avatarUrl ?? null,
    specialties: Array.isArray(user.specialties) ? [...user.specialties] : [],
    isActive: user.isActive,
    createdAt: toIso(user.createdAt),
  };
}

export function serializePublicInterviewer(user: LeanUser): PublicInterviewerDTO {
  return {
    id: String(user._id),
    name: user.name,
    bio: user.bio ?? '',
    avatarUrl: user.avatarUrl ?? null,
    specialties: Array.isArray(user.specialties) ? [...user.specialties] : [],
  };
}

export function serializeSlot(
  slot: LeanSlot,
  interviewer: Pick<LeanUser, 'name' | 'avatarUrl' | 'specialties'> | null | undefined,
  includeMeetingLink = false,
): SlotDTO {
  return {
    id: String(slot._id),
    interviewerId: String(slot.interviewerId),
    interviewerName: interviewer?.name ?? 'Interviewer',
    interviewerAvatarUrl: interviewer?.avatarUrl ?? null,
    interviewerSpecialties: Array.isArray(interviewer?.specialties) ? [...interviewer.specialties] : [],
    title: slot.title,
    startTime: toIso(slot.startTime),
    endTime: toIso(slot.endTime),
    durationMinutes: slot.durationMinutes,
    topic: slot.topic,
    meetingLink: includeMeetingLink ? (slot.meetingLink ?? null) : null,
    isBooked: slot.isBooked,
    activeBookingId: slot.activeBookingId ? String(slot.activeBookingId) : null,
    createdAt: toIso(slot.createdAt),
  };
}

export function serializeBooking(params: {
  booking: LeanBooking;
  slot?: Pick<LeanSlot, 'title' | 'meetingLink'> | null;
  studentName?: string;
  interviewer?: Pick<LeanUser, 'name' | 'avatarUrl'> | null;
  hasFeedback: boolean;
  userNameMap?: Map<string, string>;
}): BookingDTO {
  const { booking, slot, studentName, interviewer, hasFeedback, userNameMap } = params;
  const statusHistory: StatusHistoryEntry[] = (booking.statusHistory ?? []).map((entry) => {
    const changedBy = String(entry.changedBy);
    return {
      status: entry.status,
      changedBy,
      changedByName: userNameMap?.get(changedBy) ?? (changedBy === String(booking.studentId) ? (studentName ?? 'Student') : (interviewer?.name ?? 'User')),
      at: toIso(entry.at),
      note: entry.note,
    };
  });

  const revealLink = booking.status === 'Confirmed' || booking.status === 'Completed';
  return {
    id: String(booking._id),
    slotId: String(booking.slotId),
    slotTitle: slot?.title ?? `${booking.topic} Mock Interview`,
    studentId: String(booking.studentId),
    studentName: studentName ?? 'Student',
    interviewerId: String(booking.interviewerId),
    interviewerName: interviewer?.name ?? 'Interviewer',
    interviewerAvatarUrl: interviewer?.avatarUrl ?? null,
    startTime: toIso(booking.startTime),
    endTime: toIso(booking.endTime),
    durationMinutes: booking.durationMinutes,
    topic: booking.topic,
    meetingLink: revealLink ? (slot?.meetingLink ?? null) : null,
    status: booking.status,
    notes: booking.notes ?? '',
    cancellationReason: booking.cancellationReason ?? null,
    hasFeedback,
    statusHistory,
    createdAt: toIso(booking.createdAt),
    updatedAt: toIso(booking.updatedAt),
  };
}

export function serializeFeedback(params: {
  feedback: LeanFeedback;
  studentName?: string;
  interviewerName?: string;
  sessionDate?: Date | string;
}): FeedbackDTO {
  const { feedback, studentName, interviewerName, sessionDate } = params;
  return {
    id: String(feedback._id),
    bookingId: String(feedback.bookingId),
    studentId: String(feedback.studentId),
    studentName: studentName ?? 'Student',
    interviewerId: String(feedback.interviewerId),
    interviewerName: interviewerName ?? 'Interviewer',
    topic: feedback.topic,
    sessionDate: toIso(sessionDate ?? feedback.createdAt),
    scores: {
      dsa: feedback.scores.dsa,
      communication: feedback.scores.communication,
      projectKnowledge: feedback.scores.projectKnowledge,
    },
    overallScore: feedback.overallScore,
    strengths: feedback.strengths,
    improvements: feedback.improvements,
    comments: feedback.comments ?? '',
    createdAt: toIso(feedback.createdAt),
  };
}

export function serializeNotification(notification: LeanNotification): NotificationDTO {
  return {
    id: String(notification._id),
    userId: String(notification.userId),
    type: notification.type,
    title: notification.title,
    message: notification.message,
    bookingId: notification.bookingId ? String(notification.bookingId) : null,
    read: notification.read,
    createdAt: toIso(notification.createdAt),
  };
}
