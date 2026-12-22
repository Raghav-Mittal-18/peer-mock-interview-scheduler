import 'dotenv/config';
import mongoose from 'mongoose';
import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import { UserModel } from '../src/models/User.ts';
import { SlotModel } from '../src/models/Slot.ts';
import { BookingModel } from '../src/models/Booking.ts';
import { FeedbackModel } from '../src/models/Feedback.ts';

async function seed() {
  const uri = process.env.MONGODB_URI;
  if (!uri) {
    console.error('MONGODB_URI is required to run seed.ts');
    process.exit(1);
  }
  mongoose.set('strictQuery', true);
  await mongoose.connect(uri);

  const randomHash = () => bcrypt.hash(crypto.randomBytes(24).toString('hex'), 12);

  const upsertUser = async (data: {
    email: string;
    name: string;
    role: 'student' | 'interviewer';
    bio: string;
    specialties?: string[];
  }) => {
    const existing = await UserModel.findOne({ email: data.email });
    if (existing) return existing;
    return UserModel.create({
      ...data,
      passwordHash: await randomHash(),
      isActive: true,
    });
  };

  const maya = await upsertUser({
    email: 'maya.patel@peerprep.edu',
    name: 'Maya Patel',
    role: 'interviewer',
    bio: 'Senior CS mentor focusing on graphs, DP, and clear whiteboard communication.',
    specialties: ['DSA', 'System Design'],
  });
  const kenji = await upsertUser({
    email: 'kenji.takahashi@peerprep.edu',
    name: 'Kenji Takahashi',
    role: 'interviewer',
    bio: 'Alumni principal engineer mentoring distributed systems and leadership stories.',
    specialties: ['System Design', 'HR'],
  });
  const sofia = await upsertUser({
    email: 'sofia.navarro@peerprep.edu',
    name: 'Sofia Navarro',
    role: 'interviewer',
    bio: 'Frontend lead guiding React rendering performance and accessibility drills.',
    specialties: ['Frontend', 'DSA'],
  });
  const priya = await upsertUser({
    email: 'priya.nair@peerprep.edu',
    name: 'Priya Nair',
    role: 'student',
    bio: 'Junior CS student preparing for backend internships.',
  });
  const daniel = await upsertUser({
    email: 'daniel.brooks@peerprep.edu',
    name: 'Daniel Brooks',
    role: 'student',
    bio: 'Final-year student targeting frontend new-grad roles.',
  });

  const existingSlots = await SlotModel.countDocuments();
  if (existingSlots === 0) {
    const now = Date.now();
    const open1 = await SlotModel.create({
      interviewerId: maya._id,
      title: 'Trees, Graphs & Shortest Path Drill',
      startTime: new Date(now + 24 * 3600_000),
      endTime: new Date(now + 25 * 3600_000),
      durationMinutes: 60,
      topic: 'DSA',
      meetingLink: 'https://meet.jit.si/peerprep-graphs-01',
    });
    const completedSlot = await SlotModel.create({
      interviewerId: kenji._id,
      title: 'URL Shortener Architecture Walkthrough',
      startTime: new Date(now - 5 * 86400_000),
      endTime: new Date(now - 5 * 86400_000 + 3600_000),
      durationMinutes: 60,
      topic: 'System Design',
      isBooked: true,
    });
    const pendingSlot = await SlotModel.create({
      interviewerId: sofia._id,
      title: 'React State & A11y Code Review',
      startTime: new Date(now + 48 * 3600_000),
      endTime: new Date(now + 48 * 3600_000 + 45 * 60_000),
      durationMinutes: 45,
      topic: 'Frontend',
      isBooked: true,
    });
    const cancelledSlot = await SlotModel.create({
      interviewerId: maya._id,
      title: 'Dynamic Programming Walkthrough',
      startTime: new Date(now + 72 * 3600_000),
      endTime: new Date(now + 73 * 3600_000),
      durationMinutes: 60,
      topic: 'DSA',
      isBooked: false,
    });

    const completedBooking = await BookingModel.create({
      slotId: completedSlot._id,
      studentId: priya._id,
      interviewerId: kenji._id,
      status: 'Completed',
      startTime: completedSlot.startTime,
      endTime: completedSlot.endTime,
      durationMinutes: 60,
      topic: 'System Design',
      statusHistory: [
        { status: 'Pending', changedBy: priya._id, at: new Date(now - 6 * 86400_000) },
        { status: 'Confirmed', changedBy: kenji._id, at: new Date(now - 5.5 * 86400_000) },
        { status: 'Completed', changedBy: kenji._id, at: new Date(now - 4.9 * 86400_000) },
      ],
    });
    await SlotModel.updateOne({ _id: completedSlot._id }, { $set: { activeBookingId: completedBooking._id } });

    const pendingBooking = await BookingModel.create({
      slotId: pendingSlot._id,
      studentId: daniel._id,
      interviewerId: sofia._id,
      status: 'Pending',
      startTime: pendingSlot.startTime,
      endTime: pendingSlot.endTime,
      durationMinutes: 45,
      topic: 'Frontend',
      notes: 'Focusing on keyboard traps and ARIA roles.',
      statusHistory: [{ status: 'Pending', changedBy: daniel._id, at: new Date() }],
    });
    await SlotModel.updateOne({ _id: pendingSlot._id }, { $set: { activeBookingId: pendingBooking._id } });

    await BookingModel.create({
      slotId: cancelledSlot._id,
      studentId: priya._id,
      interviewerId: maya._id,
      status: 'Cancelled',
      startTime: cancelledSlot.startTime,
      endTime: cancelledSlot.endTime,
      durationMinutes: 60,
      topic: 'DSA',
      cancellationReason: 'Schedule conflict with lab exam.',
      statusHistory: [
        { status: 'Pending', changedBy: priya._id, at: new Date(now - 3600_000) },
        { status: 'Cancelled', changedBy: priya._id, at: new Date() },
      ],
    });

    await FeedbackModel.create({
      bookingId: completedBooking._id,
      studentId: priya._id,
      interviewerId: kenji._id,
      topic: 'System Design',
      scores: { dsa: 8, communication: 9, projectKnowledge: 8 },
      overallScore: 8.3,
      strengths: 'Clear functional requirements scoping and solid base62 collision reasoning.',
      improvements: 'Quantify cache memory sizing and eviction policy trade-offs earlier.',
      comments: `Next recommended open slot: ${open1.title}`,
    });
  }

  console.log('Seed completed cleanly.');
  await mongoose.disconnect();
}

seed().catch((err) => {
  console.error(err instanceof Error ? err.message : 'Seed failed');
  process.exit(1);
});
