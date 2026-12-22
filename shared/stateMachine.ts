import type { BookingStatus, Role } from './types.ts';

export type BookingAction = 'confirm' | 'cancel' | 'complete';

export interface TransitionRule {
  from: readonly BookingStatus[];
  to: BookingStatus;
  allowedActors: readonly ('student_owner' | 'interviewer_owner')[];
}

export const BOOKING_TRANSITIONS: Record<BookingAction, TransitionRule> = {
  confirm: {
    from: ['Pending'],
    to: 'Confirmed',
    allowedActors: ['interviewer_owner'],
  },
  cancel: {
    from: ['Pending', 'Confirmed'],
    to: 'Cancelled',
    allowedActors: ['student_owner', 'interviewer_owner'],
  },
  complete: {
    from: ['Confirmed'],
    to: 'Completed',
    allowedActors: ['interviewer_owner'],
  },
};

export interface TransitionCheckResult {
  allowed: boolean;
  nextStatus?: BookingStatus;
  reason?: string;
  httpStatus?: 403 | 409;
}

export function checkBookingTransition(params: {
  currentStatus: BookingStatus;
  action: BookingAction;
  actorRole: Role;
  isStudentOwner: boolean;
  isInterviewerOwner: boolean;
}): TransitionCheckResult {
  const rule = BOOKING_TRANSITIONS[params.action];
  const actorTag =
    params.actorRole === 'student' && params.isStudentOwner
      ? 'student_owner'
      : params.actorRole === 'interviewer' && params.isInterviewerOwner
        ? 'interviewer_owner'
        : null;

  if (!actorTag || !rule.allowedActors.includes(actorTag)) {
    return {
      allowed: false,
      httpStatus: 403,
      reason: `Your role is not permitted to ${params.action} this booking`,
    };
  }

  if (!rule.from.includes(params.currentStatus)) {
    return {
      allowed: false,
      httpStatus: 409,
      reason: `Cannot ${params.action} a booking in "${params.currentStatus}" status`,
    };
  }

  return {
    allowed: true,
    nextStatus: rule.to,
  };
}

export function timesOverlap(
  aStart: Date | string,
  aEnd: Date | string,
  bStart: Date | string,
  bEnd: Date | string,
): boolean {
  const as = new Date(aStart).getTime();
  const ae = new Date(aEnd).getTime();
  const bs = new Date(bStart).getTime();
  const be = new Date(bEnd).getTime();
  return as < be && bs < ae;
}
