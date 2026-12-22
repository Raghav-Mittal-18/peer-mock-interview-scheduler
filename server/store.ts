import crypto from 'node:crypto';
import type {
  AdminStatsDTO,
  BookingDTO,
  BookingStatus,
  DurationMinutes,
  FeedbackDTO,
  FeedbackScores,
  NotificationDTO,
  NotificationType,
  ProgressDTO,
  PublicInterviewerDTO,
  Role,
  SlotDTO,
  StatusHistoryEntry,
  Topic,
  UserDTO,
} from '../shared/types.ts';
import { TOPICS } from '../shared/types.ts';
import { timesOverlap } from '../shared/stateMachine.ts';
import { generateObjectId, hashPassword, sha256 } from './security.ts';

export interface StoredRefreshToken {
  hash: string;
  family: string;
  expiresAt: string;
  createdAt: string;
}

export interface StoredUser {
  id: string;
  name: string;
  email: string;
  passwordHash: string;
  role: Role;
  bio: string;
  avatarUrl: string | null;
  specialties: Topic[];
  isActive: boolean;
  failedLoginAttempts: number;
  lockUntil: string | null;
  tokenVersion: number;
  refreshTokenHashes: StoredRefreshToken[];
  createdAt: string;
  updatedAt: string;
}

export interface StoredSlot {
  id: string;
  interviewerId: string;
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

export interface StoredBooking {
  id: string;
  slotId: string;
  studentId: string;
  interviewerId: string;
  status: BookingStatus;
  startTime: string;
  endTime: string;
  durationMinutes: DurationMinutes;
  topic: Topic;
  notes: string;
  cancellationReason: string | null;
  remindersSent: { twentyFourHour: string | null; oneHour: string | null };
  statusHistory: StatusHistoryEntry[];
  createdAt: string;
  updatedAt: string;
}

export interface StoredFeedback {
  id: string;
  bookingId: string;
  studentId: string;
  interviewerId: string;
  topic: Topic;
  scores: FeedbackScores;
  overallScore: number;
  strengths: string;
  improvements: string;
  comments: string;
  createdAt: string;
}

export interface StoredNotification {
  id: string;
  userId: string;
  type: NotificationType;
  title: string;
  message: string;
  bookingId: string | null;
  read: boolean;
  createdAt: string;
}

export class StoreError extends Error {
  constructor(
    public readonly statusCode: number,
    message: string,
    public readonly code?: string,
  ) {
    super(message);
  }
}

export function toUserDTO(user: StoredUser): UserDTO {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role,
    bio: user.bio,
    avatarUrl: user.avatarUrl,
    specialties: [...user.specialties],
    isActive: user.isActive,
    createdAt: user.createdAt,
  };
}

/**
 * Concurrency-safe in-memory data store mirroring the MongoDB collections and
 * unique/partial indexes defined in backend/src/models/.
 */
export class PeerPrepStore {
  private readonly users = new Map<string, StoredUser>();
  private readonly usersByEmail = new Map<string, string>();
  private readonly slots = new Map<string, StoredSlot>();
  private readonly bookings = new Map<string, StoredBooking>();
  // Mirrors unique partial index: { slotId: 1 } where status in [Pending, Confirmed, Completed]
  private readonly activeBookingBySlot = new Map<string, string>();
  private readonly feedback = new Map<string, StoredFeedback>();
  private readonly feedbackByBooking = new Map<string, string>();
  private readonly notifications = new Map<string, StoredNotification>();
  private readonly reminderLogs = new Set<string>();
  private readonly cronLocks = new Map<string, { owner: string; lockedUntil: number }>();

  // Per-slot & per-student async mutex chains ensure atomic check-and-reserve
  private bookingLockTail: Promise<void> = Promise.resolve();
  private adminLockTail: Promise<void> = Promise.resolve();
  private adminClaimed = false;

  private withBookingMutex<T>(fn: () => Promise<T> | T): Promise<T> {
    const run = this.bookingLockTail.then(fn, fn);
    this.bookingLockTail = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  private withAdminMutex<T>(fn: () => Promise<T> | T): Promise<T> {
    const run = this.adminLockTail.then(fn, fn);
    this.adminLockTail = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  hasAnyAdmin(): boolean {
    for (const user of this.users.values()) {
      if (user.role === 'admin') return true;
    }
    return this.adminClaimed;
  }

  async createAdminOnce(input: { name: string; email: string; password: string }): Promise<StoredUser> {
    return this.withAdminMutex(async () => {
      if (this.hasAnyAdmin()) {
        throw new StoreError(409, 'Admin account is already configured', 'ADMIN_ALREADY_CONFIGURED');
      }
      return this.createUser({
        name: input.name,
        email: input.email,
        password: input.password,
        role: 'admin',
        bio: 'Platform administrator.',
      });
    });
  }

  async createUser(input: {
    name: string;
    email: string;
    password?: string;
    passwordHash?: string;
    role: Role;
    bio?: string;
    avatarUrl?: string | null;
    specialties?: Topic[];
  }): Promise<StoredUser> {
    const email = input.email.trim().toLowerCase();
    if (this.usersByEmail.has(email)) {
      throw new StoreError(409, 'An account with this email already exists', 'EMAIL_EXISTS');
    }
    const passwordHash =
      input.passwordHash ??
      (input.password ? await hashPassword(input.password) : await hashPassword(crypto.randomBytes(24).toString('hex')));
    const now = new Date().toISOString();
    const user: StoredUser = {
      id: generateObjectId(),
      name: input.name.trim(),
      email,
      passwordHash,
      role: input.role,
      bio: input.bio?.trim() ?? '',
      avatarUrl: input.avatarUrl ?? null,
      specialties: input.specialties ?? [],
      isActive: true,
      failedLoginAttempts: 0,
      lockUntil: null,
      tokenVersion: 0,
      refreshTokenHashes: [],
      createdAt: now,
      updatedAt: now,
    };
    this.users.set(user.id, user);
    this.usersByEmail.set(email, user.id);
    if (user.role === 'admin') {
      this.adminClaimed = true;
    }
    return user;
  }

  findUserByEmail(email: string): StoredUser | null {
    const id = this.usersByEmail.get(email.trim().toLowerCase());
    return id ? this.users.get(id) ?? null : null;
  }

  findUserById(id: string): StoredUser | null {
    return this.users.get(id) ?? null;
  }

  recordFailedLogin(userId: string): void {
    const user = this.users.get(userId);
    if (!user) return;
    user.failedLoginAttempts += 1;
    if (user.failedLoginAttempts >= 5) {
      user.lockUntil = new Date(Date.now() + 15 * 60 * 1000).toISOString();
    }
    user.updatedAt = new Date().toISOString();
  }

  resetFailedLogins(userId: string): void {
    const user = this.users.get(userId);
    if (!user) return;
    user.failedLoginAttempts = 0;
    user.lockUntil = null;
    user.updatedAt = new Date().toISOString();
  }

  storeRefreshToken(userId: string, token: string, family: string, expiresAt: Date): void {
    const user = this.users.get(userId);
    if (!user) return;
    const now = Date.now();
    user.refreshTokenHashes = user.refreshTokenHashes
      .filter((entry) => new Date(entry.expiresAt).getTime() > now)
      .slice(-9);
    user.refreshTokenHashes.push({
      hash: sha256(token),
      family,
      expiresAt: expiresAt.toISOString(),
      createdAt: new Date().toISOString(),
    });
  }

  consumeRefreshToken(userId: string, token: string): { valid: boolean; family?: string; reuseDetected?: boolean } {
    const user = this.users.get(userId);
    if (!user) return { valid: false };
    const hash = sha256(token);
    const idx = user.refreshTokenHashes.findIndex((entry) => entry.hash === hash);
    if (idx === -1) {
      return { valid: false, reuseDetected: true };
    }
    const [entry] = user.refreshTokenHashes.splice(idx, 1);
    if (new Date(entry.expiresAt).getTime() <= Date.now()) {
      return { valid: false };
    }
    return { valid: true, family: entry.family };
  }

  revokeRefreshFamily(userId: string, family: string): void {
    const user = this.users.get(userId);
    if (!user) return;
    user.refreshTokenHashes = user.refreshTokenHashes.filter((entry) => entry.family !== family);
  }

  revokeAllTokens(userId: string): void {
    const user = this.users.get(userId);
    if (!user) return;
    user.refreshTokenHashes = [];
    user.tokenVersion += 1;
    user.updatedAt = new Date().toISOString();
  }

  listInterviewers(): PublicInterviewerDTO[] {
    const list: PublicInterviewerDTO[] = [];
    for (const user of this.users.values()) {
      if (user.role === 'interviewer' && user.isActive) {
        list.push({
          id: user.id,
          name: user.name,
          bio: user.bio,
          avatarUrl: user.avatarUrl,
          specialties: [...user.specialties],
        });
      }
    }
    return list.sort((a, b) => a.name.localeCompare(b.name));
  }

  listAdminUsers(filters: { search?: string; role?: Role; isActive?: boolean }): UserDTO[] {
    const q = filters.search?.trim().toLowerCase();
    return Array.from(this.users.values())
      .filter((u) => {
        if (filters.role && u.role !== filters.role) return false;
        if (typeof filters.isActive === 'boolean' && u.isActive !== filters.isActive) return false;
        if (q && !u.name.toLowerCase().includes(q) && !u.email.toLowerCase().includes(q)) return false;
        return true;
      })
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map(toUserDTO);
  }

  setUserActive(userId: string, isActive: boolean): UserDTO {
    const user = this.users.get(userId);
    if (!user) throw new StoreError(404, 'User not found');
    user.isActive = isActive;
    user.updatedAt = new Date().toISOString();
    if (!isActive) {
      this.revokeAllTokens(userId);
    }
    return toUserDTO(user);
  }

  private toSlotDTO(slot: StoredSlot, includeMeetingLink = false): SlotDTO {
    const interviewer = this.users.get(slot.interviewerId);
    return {
      id: slot.id,
      interviewerId: slot.interviewerId,
      interviewerName: interviewer?.name ?? 'Interviewer',
      interviewerAvatarUrl: interviewer?.avatarUrl ?? null,
      interviewerSpecialties: interviewer?.specialties ?? [],
      title: slot.title,
      startTime: slot.startTime,
      endTime: slot.endTime,
      durationMinutes: slot.durationMinutes,
      topic: slot.topic,
      meetingLink: includeMeetingLink ? slot.meetingLink : null,
      isBooked: slot.isBooked,
      activeBookingId: slot.activeBookingId,
      createdAt: slot.createdAt,
    };
  }

  createSlot(input: {
    interviewerId: string;
    title: string;
    startTime: string;
    durationMinutes: DurationMinutes;
    topic: Topic;
    meetingLink: string | null;
    allowPast?: boolean;
  }): SlotDTO {
    const startDate = new Date(input.startTime);
    if (Number.isNaN(startDate.getTime())) {
      throw new StoreError(400, 'Invalid start time');
    }
    if (!input.allowPast && startDate.getTime() < Date.now() - 60_000) {
      throw new StoreError(400, 'Slot start time must be in the future');
    }
    const endDate = new Date(startDate.getTime() + input.durationMinutes * 60_000);

    for (const existing of this.slots.values()) {
      if (existing.interviewerId !== input.interviewerId) continue;
      if (timesOverlap(startDate, endDate, existing.startTime, existing.endTime)) {
        throw new StoreError(409, 'This slot overlaps with one of your existing slots', 'SLOT_OVERLAP');
      }
    }

    const slot: StoredSlot = {
      id: generateObjectId(),
      interviewerId: input.interviewerId,
      title: input.title,
      startTime: startDate.toISOString(),
      endTime: endDate.toISOString(),
      durationMinutes: input.durationMinutes,
      topic: input.topic,
      meetingLink: input.meetingLink,
      isBooked: false,
      activeBookingId: null,
      createdAt: new Date().toISOString(),
    };
    this.slots.set(slot.id, slot);
    return this.toSlotDTO(slot);
  }

  listSlots(filters: {
    date?: string;
    topic?: Topic;
    interviewerId?: string;
    includeBooked?: boolean;
  }): SlotDTO[] {
    return Array.from(this.slots.values())
      .filter((slot) => {
        const interviewer = this.users.get(slot.interviewerId);
        if (!interviewer || !interviewer.isActive) return false;
        if (!filters.includeBooked && slot.isBooked) return false;
        if (filters.topic && slot.topic !== filters.topic) return false;
        if (filters.interviewerId && slot.interviewerId !== filters.interviewerId) return false;
        if (filters.date && !slot.startTime.startsWith(filters.date)) return false;
        return true;
      })
      .sort((a, b) => a.startTime.localeCompare(b.startTime))
      .map((s) => this.toSlotDTO(s, false));
  }

  listInterviewerSlots(interviewerId: string): SlotDTO[] {
    return Array.from(this.slots.values())
      .filter((s) => s.interviewerId === interviewerId)
      .sort((a, b) => a.startTime.localeCompare(b.startTime))
      .map((s) => this.toSlotDTO(s, true));
  }

  updateSlot(
    slotId: string,
    interviewerId: string,
    patch: {
      title?: string;
      startTime?: string;
      durationMinutes?: DurationMinutes;
      topic?: Topic;
      meetingLink?: string | null;
    },
  ): SlotDTO {
    const slot = this.slots.get(slotId);
    if (!slot || slot.interviewerId !== interviewerId) {
      throw new StoreError(404, 'Slot not found');
    }
    if (slot.isBooked) {
      throw new StoreError(409, 'Booked slots cannot be modified', 'SLOT_BOOKED');
    }

    const nextStart = patch.startTime ? new Date(patch.startTime) : new Date(slot.startTime);
    if (Number.isNaN(nextStart.getTime())) {
      throw new StoreError(400, 'Invalid start time');
    }
    const nextDuration = patch.durationMinutes ?? slot.durationMinutes;
    const nextEnd = new Date(nextStart.getTime() + nextDuration * 60_000);

    if (nextStart.getTime() < Date.now() - 60_000) {
      throw new StoreError(400, 'Slot start time must be in the future');
    }

    for (const existing of this.slots.values()) {
      if (existing.id === slotId || existing.interviewerId !== interviewerId) continue;
      if (timesOverlap(nextStart, nextEnd, existing.startTime, existing.endTime)) {
        throw new StoreError(409, 'Updated time overlaps with another slot', 'SLOT_OVERLAP');
      }
    }

    slot.title = patch.title ?? slot.title;
    slot.startTime = nextStart.toISOString();
    slot.endTime = nextEnd.toISOString();
    slot.durationMinutes = nextDuration;
    slot.topic = patch.topic ?? slot.topic;
    if (patch.meetingLink !== undefined) slot.meetingLink = patch.meetingLink;

    return this.toSlotDTO(slot, true);
  }

  deleteSlot(slotId: string, interviewerId: string): void {
    const slot = this.slots.get(slotId);
    if (!slot || slot.interviewerId !== interviewerId) {
      throw new StoreError(404, 'Slot not found');
    }
    if (slot.isBooked) {
      throw new StoreError(409, 'Cannot delete a slot with an active booking', 'SLOT_BOOKED');
    }
    this.slots.delete(slotId);
  }

  toBookingDTO(booking: StoredBooking): BookingDTO {
    const slot = this.slots.get(booking.slotId);
    const student = this.users.get(booking.studentId);
    const interviewer = this.users.get(booking.interviewerId);
    return {
      id: booking.id,
      slotId: booking.slotId,
      slotTitle: slot?.title ?? `${booking.topic} Mock Interview`,
      studentId: booking.studentId,
      studentName: student?.name ?? 'Student',
      interviewerId: booking.interviewerId,
      interviewerName: interviewer?.name ?? 'Interviewer',
      interviewerAvatarUrl: interviewer?.avatarUrl ?? null,
      startTime: booking.startTime,
      endTime: booking.endTime,
      durationMinutes: booking.durationMinutes,
      topic: booking.topic,
      meetingLink: booking.status === 'Confirmed' || booking.status === 'Completed' ? slot?.meetingLink ?? null : null,
      status: booking.status,
      notes: booking.notes,
      cancellationReason: booking.cancellationReason,
      hasFeedback: this.feedbackByBooking.has(booking.id),
      statusHistory: booking.statusHistory.map((h) => ({ ...h })),
      createdAt: booking.createdAt,
      updatedAt: booking.updatedAt,
    };
  }

  async createBookingAtomic(input: {
    slotId: string;
    studentId: string;
    notes: string;
    forcedStatus?: BookingStatus;
  }): Promise<BookingDTO> {
    return this.withBookingMutex(async () => {
      const slot = this.slots.get(input.slotId);
      if (!slot) {
        throw new StoreError(404, 'Slot not found');
      }
      const interviewer = this.users.get(slot.interviewerId);
      if (!interviewer || !interviewer.isActive) {
        throw new StoreError(409, 'This interviewer is no longer accepting bookings', 'INTERVIEWER_INACTIVE');
      }
      if (!input.forcedStatus && new Date(slot.startTime).getTime() < Date.now() - 60_000) {
        throw new StoreError(409, 'This slot has already started or expired', 'SLOT_EXPIRED');
      }
      if (slot.interviewerId === input.studentId) {
        throw new StoreError(400, 'You cannot book your own slot');
      }

      // Atomic condition mirroring findOneAndUpdate({ _id, isBooked: false }) + partial unique index
      if (slot.isBooked || this.activeBookingBySlot.has(slot.id)) {
        throw new StoreError(409, 'This slot has already been booked', 'SLOT_ALREADY_BOOKED');
      }

      // Prevent overlapping bookings for the same student
      for (const existing of this.bookings.values()) {
        if (existing.studentId !== input.studentId) continue;
        if (existing.status === 'Cancelled') continue;
        if (timesOverlap(slot.startTime, slot.endTime, existing.startTime, existing.endTime)) {
          throw new StoreError(409, 'You already have a booking that overlaps with this time', 'STUDENT_OVERLAP');
        }
      }

      const student = this.users.get(input.studentId);
      const now = new Date().toISOString();
      const status: BookingStatus = input.forcedStatus ?? 'Pending';
      const booking: StoredBooking = {
        id: generateObjectId(),
        slotId: slot.id,
        studentId: input.studentId,
        interviewerId: slot.interviewerId,
        status,
        startTime: slot.startTime,
        endTime: slot.endTime,
        durationMinutes: slot.durationMinutes,
        topic: slot.topic,
        notes: input.notes,
        cancellationReason: null,
        remindersSent: { twentyFourHour: null, oneHour: null },
        statusHistory: [
          {
            status,
            changedBy: input.studentId,
            changedByName: student?.name ?? 'Student',
            at: now,
          },
        ],
        createdAt: now,
        updatedAt: now,
      };

      slot.isBooked = status !== 'Cancelled';
      slot.activeBookingId = status !== 'Cancelled' ? booking.id : null;
      this.bookings.set(booking.id, booking);
      if (status !== 'Cancelled') {
        this.activeBookingBySlot.set(slot.id, booking.id);
      }

      return this.toBookingDTO(booking);
    });
  }

  getRawBooking(bookingId: string): StoredBooking | null {
    return this.bookings.get(bookingId) ?? null;
  }

  listBookingsForUser(userId: string, role: Role, status?: BookingStatus): BookingDTO[] {
    return Array.from(this.bookings.values())
      .filter((b) => {
        if (role === 'student' && b.studentId !== userId) return false;
        if (role === 'interviewer' && b.interviewerId !== userId) return false;
        if (status && b.status !== status) return false;
        return true;
      })
      .sort((a, b) => b.startTime.localeCompare(a.startTime))
      .map((b) => this.toBookingDTO(b));
  }

  async transitionBookingStatus(input: {
    bookingId: string;
    expectedStatus?: BookingStatus;
    nextStatus: BookingStatus;
    changedBy: string;
    note?: string;
    cancellationReason?: string;
  }): Promise<BookingDTO> {
    return this.withBookingMutex(async () => {
      const booking = this.bookings.get(input.bookingId);
      if (!booking) throw new StoreError(404, 'Booking not found');
      if (input.expectedStatus && booking.status !== input.expectedStatus) {
        throw new StoreError(
          409,
          'Booking status changed concurrently. Please refresh and try again.',
          'CONCURRENT_MODIFICATION',
        );
      }
      const actor = this.users.get(input.changedBy);
      const now = new Date().toISOString();

      booking.status = input.nextStatus;
      booking.updatedAt = now;
      if (input.cancellationReason) {
        booking.cancellationReason = input.cancellationReason;
      }
      booking.statusHistory.push({
        status: input.nextStatus,
        changedBy: input.changedBy,
        changedByName: actor?.name ?? 'User',
        at: now,
        note: input.note,
      });

      if (input.nextStatus === 'Cancelled') {
        const slot = this.slots.get(booking.slotId);
        if (slot && slot.activeBookingId === booking.id) {
          slot.isBooked = false;
          slot.activeBookingId = null;
        }
        if (this.activeBookingBySlot.get(booking.slotId) === booking.id) {
          this.activeBookingBySlot.delete(booking.slotId);
        }
      }

      return this.toBookingDTO(booking);
    });
  }

  private toFeedbackDTO(item: StoredFeedback): FeedbackDTO {
    const booking = this.bookings.get(item.bookingId);
    const student = this.users.get(item.studentId);
    const interviewer = this.users.get(item.interviewerId);
    return {
      id: item.id,
      bookingId: item.bookingId,
      studentId: item.studentId,
      studentName: student?.name ?? 'Student',
      interviewerId: item.interviewerId,
      interviewerName: interviewer?.name ?? 'Interviewer',
      topic: item.topic,
      sessionDate: booking?.startTime ?? item.createdAt,
      scores: { ...item.scores },
      overallScore: item.overallScore,
      strengths: item.strengths,
      improvements: item.improvements,
      comments: item.comments,
      createdAt: item.createdAt,
    };
  }

  createFeedback(input: {
    bookingId: string;
    interviewerId: string;
    scores: FeedbackScores;
    strengths: string;
    improvements: string;
    comments: string;
  }): FeedbackDTO {
    const booking = this.bookings.get(input.bookingId);
    if (!booking || booking.interviewerId !== input.interviewerId) {
      throw new StoreError(404, 'Booking not found');
    }
    if (booking.status !== 'Completed') {
      throw new StoreError(409, 'Feedback can only be submitted for completed bookings', 'BOOKING_NOT_COMPLETED');
    }
    if (this.feedbackByBooking.has(booking.id)) {
      throw new StoreError(409, 'Feedback has already been submitted for this booking', 'FEEDBACK_EXISTS');
    }

    const overallScore =
      Math.round(((input.scores.dsa + input.scores.communication + input.scores.projectKnowledge) / 3) * 10) / 10;

    const record: StoredFeedback = {
      id: generateObjectId(),
      bookingId: booking.id,
      studentId: booking.studentId,
      interviewerId: booking.interviewerId,
      topic: booking.topic,
      scores: { ...input.scores },
      overallScore,
      strengths: input.strengths,
      improvements: input.improvements,
      comments: input.comments,
      createdAt: new Date().toISOString(),
    };
    this.feedback.set(record.id, record);
    this.feedbackByBooking.set(booking.id, record.id);
    return this.toFeedbackDTO(record);
  }

  getFeedbackForBooking(bookingId: string, requesterId: string): FeedbackDTO {
    const booking = this.bookings.get(bookingId);
    if (!booking || (booking.studentId !== requesterId && booking.interviewerId !== requesterId)) {
      throw new StoreError(404, 'Feedback not found');
    }
    const fid = this.feedbackByBooking.get(bookingId);
    if (!fid) {
      throw new StoreError(404, 'Feedback has not been submitted yet');
    }
    const record = this.feedback.get(fid);
    if (!record) {
      throw new StoreError(404, 'Feedback not found');
    }
    return this.toFeedbackDTO(record);
  }

  getProgressForStudent(studentId: string): ProgressDTO {
    const bookings = Array.from(this.bookings.values()).filter((b) => b.studentId === studentId);
    const feedbackList = Array.from(this.feedback.values())
      .filter((f) => f.studentId === studentId)
      .sort((a, b) => {
        const ba = this.bookings.get(a.bookingId)?.startTime ?? a.createdAt;
        const bb = this.bookings.get(b.bookingId)?.startTime ?? b.createdAt;
        return ba.localeCompare(bb);
      });

    const timeline = feedbackList.map((f) => {
      const booking = this.bookings.get(f.bookingId);
      const dateStr = booking?.startTime ?? f.createdAt;
      const d = new Date(dateStr);
      const label = d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
      return {
        bookingId: f.bookingId,
        date: dateStr,
        label,
        topic: f.topic,
        dsa: f.scores.dsa,
        communication: f.scores.communication,
        projectKnowledge: f.scores.projectKnowledge,
        overall: f.overallScore,
      };
    });

    const count = feedbackList.length;
    const avg = (fn: (f: StoredFeedback) => number) =>
      count === 0 ? 0 : Math.round((feedbackList.reduce((sum, f) => sum + fn(f), 0) / count) * 10) / 10;

    const trendDelta =
      timeline.length >= 2
        ? Math.round((timeline[timeline.length - 1].overall - timeline[0].overall) * 10) / 10
        : 0;

    const byTopic = TOPICS.map((topic) => {
      const items = feedbackList.filter((f) => f.topic === topic);
      return {
        topic,
        count: items.length,
        avgOverall:
          items.length === 0
            ? 0
            : Math.round((items.reduce((s, f) => s + f.overallScore, 0) / items.length) * 10) / 10,
      };
    }).filter((entry) => entry.count > 0);

    return {
      totalSessions: bookings.filter((b) => b.status !== 'Cancelled').length,
      completedSessions: bookings.filter((b) => b.status === 'Completed').length,
      upcomingSessions: bookings.filter(
        (b) => (b.status === 'Confirmed' || b.status === 'Pending') && new Date(b.startTime).getTime() >= Date.now(),
      ).length,
      feedbackCount: count,
      averages: {
        dsa: avg((f) => f.scores.dsa),
        communication: avg((f) => f.scores.communication),
        projectKnowledge: avg((f) => f.scores.projectKnowledge),
        overall: avg((f) => f.overallScore),
      },
      trendDelta,
      byTopic,
      timeline,
    };
  }

  createNotification(input: {
    userId: string;
    type: NotificationType;
    title: string;
    message: string;
    bookingId?: string | null;
  }): NotificationDTO {
    const record: StoredNotification = {
      id: generateObjectId(),
      userId: input.userId,
      type: input.type,
      title: input.title,
      message: input.message,
      bookingId: input.bookingId ?? null,
      read: false,
      createdAt: new Date().toISOString(),
    };
    this.notifications.set(record.id, record);
    return { ...record };
  }

  listNotifications(userId: string): { notifications: NotificationDTO[]; unreadCount: number } {
    const all = Array.from(this.notifications.values())
      .filter((n) => n.userId === userId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    return {
      notifications: all.slice(0, 100).map((n) => ({ ...n })),
      unreadCount: all.filter((n) => !n.read).length,
    };
  }

  markNotificationRead(notificationId: string, userId: string): NotificationDTO {
    const record = this.notifications.get(notificationId);
    if (!record || record.userId !== userId) {
      throw new StoreError(404, 'Notification not found');
    }
    record.read = true;
    return { ...record };
  }

  markAllNotificationsRead(userId: string): number {
    let updated = 0;
    for (const record of this.notifications.values()) {
      if (record.userId === userId && !record.read) {
        record.read = true;
        updated += 1;
      }
    }
    return updated;
  }

  listConfirmedBookingsDueForReminder(kind: '24h' | '1h', nowMs = Date.now()): StoredBooking[] {
    const windowMs = kind === '24h' ? 24 * 3600_000 : 60 * 60_000;
    const minMs = kind === '24h' ? 60 * 60_000 : 0;
    return Array.from(this.bookings.values()).filter((b) => {
      if (b.status !== 'Confirmed') return false;
      const startMs = new Date(b.startTime).getTime();
      const diff = startMs - nowMs;
      if (diff <= minMs || diff > windowMs) return false;
      const key = `${b.id}:${kind}`;
      if (this.reminderLogs.has(key)) return false;
      return kind === '24h' ? !b.remindersSent.twentyFourHour : !b.remindersSent.oneHour;
    });
  }

  markReminderSentIdempotent(bookingId: string, kind: '24h' | '1h'): boolean {
    const key = `${bookingId}:${kind}`;
    if (this.reminderLogs.has(key)) return false;
    this.reminderLogs.add(key);
    const booking = this.bookings.get(bookingId);
    if (booking) {
      const now = new Date().toISOString();
      if (kind === '24h') booking.remindersSent.twentyFourHour = now;
      else booking.remindersSent.oneHour = now;
    }
    return true;
  }

  acquireCronLock(name: string, owner: string, ttlMs: number): boolean {
    const now = Date.now();
    const existing = this.cronLocks.get(name);
    if (existing && existing.lockedUntil > now && existing.owner !== owner) {
      return false;
    }
    this.cronLocks.set(name, { owner, lockedUntil: now + ttlMs });
    return true;
  }

  releaseCronLock(name: string, owner: string): void {
    const existing = this.cronLocks.get(name);
    if (existing && existing.owner === owner) {
      this.cronLocks.delete(name);
    }
  }

  getAdminStats(): AdminStatsDTO {
    const usersByRole: Record<Role, number> = { student: 0, interviewer: 0, admin: 0 };
    let activeUsers = 0;
    let inactiveUsers = 0;
    for (const u of this.users.values()) {
      usersByRole[u.role] += 1;
      if (u.isActive) activeUsers += 1;
      else inactiveUsers += 1;
    }

    const bookingsByStatus: Record<BookingStatus, number> = {
      Pending: 0,
      Confirmed: 0,
      Completed: 0,
      Cancelled: 0,
    };
    for (const b of this.bookings.values()) {
      bookingsByStatus[b.status] += 1;
    }

    const allSlots = Array.from(this.slots.values());
    const allFeedback = Array.from(this.feedback.values());
    const fc = allFeedback.length;
    const avg = (fn: (f: StoredFeedback) => number) =>
      fc === 0 ? 0 : Math.round((allFeedback.reduce((s, f) => s + fn(f), 0) / fc) * 10) / 10;

    return {
      usersByRole,
      activeUsers,
      inactiveUsers,
      bookingsByStatus,
      totalSlots: allSlots.length,
      openSlots: allSlots.filter((s) => !s.isBooked).length,
      completedSessions: bookingsByStatus.Completed,
      feedbackCount: fc,
      averageScores: {
        dsa: avg((f) => f.scores.dsa),
        communication: avg((f) => f.scores.communication),
        projectKnowledge: avg((f) => f.scores.projectKnowledge),
        overall: avg((f) => f.overallScore),
      },
    };
  }
}

export async function seedInitialData(
  store: PeerPrepStore,
  adminEnv?: { email: string | null; password: string | null; name: string },
): Promise<void> {
  if (adminEnv?.email && adminEnv?.password) {
    await store.createUser({
      name: adminEnv.name,
      email: adminEnv.email,
      password: adminEnv.password,
      role: 'admin',
      bio: 'Platform operations and moderation administrator.',
    });
  }

  // Realistic interviewers with generated dark-studio portraits (unusable random password hash)
  const unusableSeedHash = await hashPassword(crypto.randomBytes(32).toString('hex'));
  const maya = await store.createUser({
    name: 'Maya Patel',
    email: 'maya.patel@peerprep.edu',
    passwordHash: unusableSeedHash,
    role: 'interviewer',
    bio: 'Senior CS mentor focusing on graph algorithms, dynamic programming, and clear whiteboard communication.',
    avatarUrl: '/src/assets/images/interviewer_maya_1797860664513.jpg',
    specialties: ['DSA', 'System Design'],
  });

  const kenji = await store.createUser({
    name: 'Kenji Takahashi',
    email: 'kenji.takahashi@peerprep.edu',
    passwordHash: unusableSeedHash,
    role: 'interviewer',
    bio: 'Alumni principal engineer mentoring distributed caching, sharding, and behavioral leadership narratives.',
    avatarUrl: '/src/assets/images/interviewer_arjun_1797860664685.jpg',
    specialties: ['System Design', 'HR'],
  });

  const sofia = await store.createUser({
    name: 'Sofia Navarro',
    email: 'sofia.navarro@peerprep.edu',
    passwordHash: unusableSeedHash,
    role: 'interviewer',
    bio: 'Frontend engineering lead guiding React architecture, rendering performance, and accessible UI drills.',
    avatarUrl: '/src/assets/images/interviewer_sofia_1797860665790.jpg',
    specialties: ['Frontend', 'DSA'],
  });

  const priya = await store.createUser({
    name: 'Priya Nair',
    email: 'priya.nair@peerprep.edu',
    passwordHash: unusableSeedHash,
    role: 'student',
    bio: 'Junior CS student preparing for summer backend internships.',
  });

  const daniel = await store.createUser({
    name: 'Daniel Brooks',
    email: 'daniel.brooks@peerprep.edu',
    passwordHash: unusableSeedHash,
    role: 'student',
    bio: 'Final-year student targeting frontend and full-stack new-grad roles.',
  });

  const now = Date.now();
  const hours = (h: number) => new Date(now + h * 3600_000).toISOString();
  const daysAgo = (d: number) => new Date(now - d * 86400_000).toISOString();

  // Open upcoming slots
  store.createSlot({
    interviewerId: maya.id,
    title: 'Trees, Graphs & Shortest Path Drill',
    startTime: hours(6),
    durationMinutes: 60,
    topic: 'DSA',
    meetingLink: 'https://meet.jit.si/peerprep-graphs-01',
  });
  store.createSlot({
    interviewerId: kenji.id,
    title: 'Design a Rate Limiter & API Gateway',
    startTime: hours(20),
    durationMinutes: 60,
    topic: 'System Design',
    meetingLink: 'https://meet.jit.si/peerprep-sysdesign-02',
  });
  store.createSlot({
    interviewerId: sofia.id,
    title: 'React State, Memoization & A11y Review',
    startTime: hours(28),
    durationMinutes: 45,
    topic: 'Frontend',
    meetingLink: 'https://meet.jit.si/peerprep-frontend-03',
  });
  store.createSlot({
    interviewerId: kenji.id,
    title: 'Behavioral STAR Stories & Conflict Resolution',
    startTime: hours(48),
    durationMinutes: 45,
    topic: 'HR',
    meetingLink: 'https://meet.jit.si/peerprep-hr-04',
  });
  store.createSlot({
    interviewerId: maya.id,
    title: 'Dynamic Programming Patterns Workshop',
    startTime: hours(54),
    durationMinutes: 60,
    topic: 'DSA',
    meetingLink: 'https://meet.jit.si/peerprep-dp-05',
  });
  store.createSlot({
    interviewerId: sofia.id,
    title: 'Building a Debounced Search Combobox',
    startTime: hours(72),
    durationMinutes: 60,
    topic: 'Frontend',
    meetingLink: 'https://meet.jit.si/peerprep-combobox-06',
  });

  // Historical completed slots + feedback for rich charts and admin stats
  const past1 = store.createSlot({
    interviewerId: maya.id,
    title: 'Arrays, Two Pointers & Sliding Window',
    startTime: daysAgo(14),
    durationMinutes: 45,
    topic: 'DSA',
    meetingLink: 'https://meet.jit.si/peerprep-past-01',
    allowPast: true,
  });
  const past2 = store.createSlot({
    interviewerId: kenji.id,
    title: 'URL Shortener Architecture Walkthrough',
    startTime: daysAgo(9),
    durationMinutes: 60,
    topic: 'System Design',
    meetingLink: 'https://meet.jit.si/peerprep-past-02',
    allowPast: true,
  });
  const past3 = store.createSlot({
    interviewerId: sofia.id,
    title: 'DOM Events & Async UI State',
    startTime: daysAgo(4),
    durationMinutes: 45,
    topic: 'Frontend',
    meetingLink: 'https://meet.jit.si/peerprep-past-03',
    allowPast: true,
  });
  const upcomingConfirmed = store.createSlot({
    interviewerId: maya.id,
    title: 'Heaps, Intervals & Greedy Proofs',
    startTime: hours(18),
    durationMinutes: 45,
    topic: 'DSA',
    meetingLink: 'https://meet.jit.si/peerprep-conf-04',
  });
  const pendingSlot = store.createSlot({
    interviewerId: sofia.id,
    title: 'CSS Layout & Component API Design',
    startTime: hours(36),
    durationMinutes: 45,
    topic: 'Frontend',
    meetingLink: 'https://meet.jit.si/peerprep-pend-05',
  });

  const b1 = await store.createBookingAtomic({
    slotId: past1.id,
    studentId: priya.id,
    notes: 'Want to improve edge-case testing before coding.',
    forcedStatus: 'Completed',
  });
  const b2 = await store.createBookingAtomic({
    slotId: past2.id,
    studentId: priya.id,
    notes: 'Practicing capacity estimation and database sharding.',
    forcedStatus: 'Completed',
  });
  const b3 = await store.createBookingAtomic({
    slotId: past3.id,
    studentId: daniel.id,
    notes: 'Reviewing stale closures and race conditions in React.',
    forcedStatus: 'Completed',
  });
  const b4 = await store.createBookingAtomic({
    slotId: upcomingConfirmed.id,
    studentId: priya.id,
    notes: 'Looking forward to timed interval problems.',
    forcedStatus: 'Confirmed',
  });
  await store.createBookingAtomic({
    slotId: pendingSlot.id,
    studentId: daniel.id,
    notes: 'Would like feedback on keyboard accessibility patterns.',
    forcedStatus: 'Pending',
  });

  store.createFeedback({
    bookingId: b1.id,
    interviewerId: maya.id,
    scores: { dsa: 7, communication: 8, projectKnowledge: 7 },
    strengths: 'Clear brute-force to optimal progression and strong Big-O reasoning.',
    improvements: 'Narrate boundary checks for empty inputs and duplicate elements before running.',
    comments: 'Solid baseline session. Focus on interval and graph templates next.',
  });
  store.createFeedback({
    bookingId: b2.id,
    interviewerId: kenji.id,
    scores: { dsa: 8, communication: 9, projectKnowledge: 8 },
    strengths: 'Structured requirements gathering cleanly and justified base62 key collision handling.',
    improvements: 'Quantify cache eviction memory overhead earlier in the design.',
    comments: 'Big jump in clarity compared with typical junior interviews.',
  });
  store.createFeedback({
    bookingId: b3.id,
    interviewerId: sofia.id,
    scores: { dsa: 8, communication: 8, projectKnowledge: 9 },
    strengths: 'Identified stale closure bug fast and proposed an AbortController cleanup.',
    improvements: 'Keep component prop interfaces narrower to avoid unnecessary re-renders.',
    comments: 'Ready for production frontend live-coding rounds.',
  });

  store.createNotification({
    userId: priya.id,
    type: 'booking_confirmed',
    title: 'Interview confirmed',
    message: 'Maya Patel confirmed "Heaps, Intervals & Greedy Proofs".',
    bookingId: b4.id,
  });
}
