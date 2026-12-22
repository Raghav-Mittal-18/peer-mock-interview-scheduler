import mongoose from 'mongoose';
import { BookingModel } from '../models/Booking.ts';
import { SlotModel } from '../models/Slot.ts';
import { FeedbackModel } from '../models/Feedback.ts';
import { UserModel } from '../models/User.ts';
import { HttpError } from '../middleware/errorHandler.ts';
import type { AdminStatsDTO, BookingStatus, ProgressDTO, Role, Topic } from '../../../shared/types.ts';
import { BOOKING_STATUSES, TOPICS } from '../../../shared/types.ts';
import { serializeBooking, type LeanBooking, type LeanSlot, type LeanUser } from '../utils/dto.ts';

function round1(value: unknown): number {
  const num = typeof value === 'number' && Number.isFinite(value) ? value : 0;
  return Math.round(num * 10) / 10;
}

/**
 * Atomic double-booking prevention in MongoDB:
 * 1) Conditional findOneAndUpdate claims the slot only if isBooked === false.
 * 2) Verifies the interviewer is active and the slot is not in the past.
 * 3) Partial unique index on bookings.slotId enforces one active booking per slot.
 * 4) Overlapping-booking guard blocks a student from double-scheduling the same hour.
 */
export async function bookSlotAtomicallyInMongo(input: {
  slotId: string;
  studentId: string;
  notes: string;
}) {
  const claimedSlot = await SlotModel.findOneAndUpdate(
    { _id: input.slotId, isBooked: false },
    { $set: { isBooked: true } },
    { new: true },
  );

  if (!claimedSlot) {
    const exists = await SlotModel.exists({ _id: input.slotId });
    if (!exists) {
      throw new HttpError(404, 'Slot not found', 'NOT_FOUND');
    }
    throw new HttpError(409, 'This slot has already been booked', 'SLOT_ALREADY_BOOKED');
  }

  const releaseClaim = () =>
    SlotModel.updateOne(
      { _id: claimedSlot._id, isBooked: true, activeBookingId: null },
      { $set: { isBooked: false } },
    );

  if (claimedSlot.startTime.getTime() < Date.now() - 60_000) {
    await releaseClaim();
    throw new HttpError(409, 'This slot has already started or expired', 'SLOT_EXPIRED');
  }

  if (String(claimedSlot.interviewerId) === input.studentId) {
    await releaseClaim();
    throw new HttpError(400, 'You cannot book your own slot');
  }

  const [interviewer, student] = await Promise.all([
    UserModel.findById(claimedSlot.interviewerId).select('name avatarUrl isActive').lean(),
    UserModel.findById(input.studentId).select('name').lean(),
  ]);

  if (!interviewer || !interviewer.isActive) {
    await releaseClaim();
    throw new HttpError(409, 'This interviewer is no longer accepting bookings', 'INTERVIEWER_INACTIVE');
  }

  const overlap = await BookingModel.exists({
    studentId: input.studentId,
    status: { $in: ['Pending', 'Confirmed', 'Completed'] },
    startTime: { $lt: claimedSlot.endTime },
    endTime: { $gt: claimedSlot.startTime },
  });

  if (overlap) {
    await releaseClaim();
    throw new HttpError(409, 'You already have a booking that overlaps with this time', 'STUDENT_OVERLAP');
  }

  try {
    const booking = await BookingModel.create({
      slotId: claimedSlot._id,
      studentId: input.studentId,
      interviewerId: claimedSlot.interviewerId,
      status: 'Pending',
      startTime: claimedSlot.startTime,
      endTime: claimedSlot.endTime,
      durationMinutes: claimedSlot.durationMinutes,
      topic: claimedSlot.topic,
      notes: input.notes,
      statusHistory: [{ status: 'Pending', changedBy: input.studentId, at: new Date() }],
    });
    await SlotModel.updateOne({ _id: claimedSlot._id }, { $set: { activeBookingId: booking._id } });

    return serializeBooking({
      booking: booking.toObject() as unknown as LeanBooking,
      slot: claimedSlot.toObject() as unknown as LeanSlot,
      studentName: student?.name ?? 'Student',
      interviewer: interviewer as Pick<LeanUser, 'name' | 'avatarUrl'>,
      hasFeedback: false,
      userNameMap: new Map([[input.studentId, student?.name ?? 'Student']]),
    });
  } catch (err) {
    await releaseClaim();
    if (typeof err === 'object' && err !== null && 'code' in err && (err as { code?: number }).code === 11000) {
      throw new HttpError(409, 'This slot has already been booked', 'SLOT_ALREADY_BOOKED');
    }
    throw err;
  }
}

export async function hydrateBookingsInMongo(bookings: LeanBooking[]) {
  if (bookings.length === 0) return [];

  const slotIds = Array.from(new Set(bookings.map((b) => String(b.slotId))));
  const bookingIds = bookings.map((b) => b._id);
  const userIds = new Set<string>();
  for (const b of bookings) {
    userIds.add(String(b.studentId));
    userIds.add(String(b.interviewerId));
    for (const h of b.statusHistory ?? []) {
      userIds.add(String(h.changedBy));
    }
  }

  const [slots, users, feedbacks] = await Promise.all([
    SlotModel.find({ _id: { $in: slotIds } }).select('title meetingLink').lean(),
    UserModel.find({ _id: { $in: Array.from(userIds) } }).select('name avatarUrl').lean(),
    FeedbackModel.find({ bookingId: { $in: bookingIds } }).select('bookingId').lean(),
  ]);

  const slotMap = new Map(slots.map((s) => [String(s._id), s as unknown as LeanSlot]));
  const userMap = new Map(users.map((u) => [String(u._id), u as unknown as LeanUser]));
  const nameMap = new Map(users.map((u) => [String(u._id), u.name]));
  const feedbackSet = new Set(feedbacks.map((f) => String(f.bookingId)));

  return bookings.map((booking) =>
    serializeBooking({
      booking,
      slot: slotMap.get(String(booking.slotId)) ?? null,
      studentName: userMap.get(String(booking.studentId))?.name,
      interviewer: userMap.get(String(booking.interviewerId)) ?? null,
      hasFeedback: feedbackSet.has(String(booking._id)),
      userNameMap: nameMap,
    }),
  );
}

export async function aggregateStudentProgressInMongo(studentId: string): Promise<ProgressDTO> {
  const oid = new mongoose.Types.ObjectId(studentId);
  const now = new Date();

  const [bookings, feedbackDocs] = await Promise.all([
    BookingModel.find({ studentId: oid }).select('status startTime').lean(),
    FeedbackModel.find({ studentId: oid }).lean(),
  ]);

  const bookingStartMap = new Map(bookings.map((b) => [String(b._id), b.startTime]));
  const sortedFeedback = [...feedbackDocs].sort((a, b) => {
    const da = (bookingStartMap.get(String(a.bookingId)) ?? (a as { createdAt?: Date }).createdAt ?? new Date()).getTime();
    const db = (bookingStartMap.get(String(b.bookingId)) ?? (b as { createdAt?: Date }).createdAt ?? new Date()).getTime();
    return da - db;
  });

  const timeline = sortedFeedback.map((f) => {
    const d = bookingStartMap.get(String(f.bookingId)) ?? (f as { createdAt?: Date }).createdAt ?? new Date();
    const dateObj = d instanceof Date ? d : new Date(d);
    return {
      bookingId: String(f.bookingId),
      date: dateObj.toISOString(),
      label: dateObj.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }),
      topic: f.topic as Topic,
      dsa: f.scores.dsa,
      communication: f.scores.communication,
      projectKnowledge: f.scores.projectKnowledge,
      overall: f.overallScore,
    };
  });

  const count = sortedFeedback.length;
  const avg = (getter: (f: (typeof sortedFeedback)[number]) => number) =>
    count === 0 ? 0 : round1(sortedFeedback.reduce((sum, item) => sum + getter(item), 0) / count);

  const byTopic = TOPICS.map((topic) => {
    const matching = sortedFeedback.filter((f) => f.topic === topic);
    return {
      topic,
      count: matching.length,
      avgOverall:
        matching.length === 0
          ? 0
          : round1(matching.reduce((sum, f) => sum + f.overallScore, 0) / matching.length),
    };
  }).filter((entry) => entry.count > 0);

  const trendDelta =
    timeline.length >= 2
      ? round1(timeline[timeline.length - 1].overall - timeline[0].overall)
      : 0;

  return {
    totalSessions: bookings.filter((b) => b.status !== 'Cancelled').length,
    completedSessions: bookings.filter((b) => b.status === 'Completed').length,
    upcomingSessions: bookings.filter(
      (b) => (b.status === 'Confirmed' || b.status === 'Pending') && b.startTime.getTime() >= now.getTime(),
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

export async function buildAdminStatsInMongo(): Promise<AdminStatsDTO> {
  const [roleAgg, activeCount, inactiveCount, statusAgg, totalSlots, openSlots, scoreAgg] = await Promise.all([
    UserModel.aggregate([{ $group: { _id: '$role', count: { $sum: 1 } } }]),
    UserModel.countDocuments({ isActive: true }),
    UserModel.countDocuments({ isActive: false }),
    BookingModel.aggregate([{ $group: { _id: '$status', count: { $sum: 1 } } }]),
    SlotModel.countDocuments(),
    SlotModel.countDocuments({ isBooked: false }),
    FeedbackModel.aggregate([
      {
        $group: {
          _id: null,
          dsa: { $avg: '$scores.dsa' },
          communication: { $avg: '$scores.communication' },
          projectKnowledge: { $avg: '$scores.projectKnowledge' },
          overall: { $avg: '$overallScore' },
          feedbackCount: { $sum: 1 },
        },
      },
    ]),
  ]);

  const usersByRole: Record<Role, number> = { student: 0, interviewer: 0, admin: 0 };
  for (const row of roleAgg as Array<{ _id: Role; count: number }>) {
    if (row._id in usersByRole) {
      usersByRole[row._id] = row.count;
    }
  }

  const bookingsByStatus: Record<BookingStatus, number> = {
    Pending: 0,
    Confirmed: 0,
    Completed: 0,
    Cancelled: 0,
  };
  for (const row of statusAgg as Array<{ _id: BookingStatus; count: number }>) {
    if (BOOKING_STATUSES.includes(row._id)) {
      bookingsByStatus[row._id] = row.count;
    }
  }

  const scores = scoreAgg[0] as
    | { dsa?: number; communication?: number; projectKnowledge?: number; overall?: number; feedbackCount?: number }
    | undefined;

  return {
    usersByRole,
    activeUsers: activeCount,
    inactiveUsers: inactiveCount,
    bookingsByStatus,
    totalSlots,
    openSlots,
    completedSessions: bookingsByStatus.Completed,
    feedbackCount: scores?.feedbackCount ?? 0,
    averageScores: {
      dsa: round1(scores?.dsa),
      communication: round1(scores?.communication),
      projectKnowledge: round1(scores?.projectKnowledge),
      overall: round1(scores?.overall),
    },
  };
}
