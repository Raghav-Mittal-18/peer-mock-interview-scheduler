import { describe, expect, it } from 'vitest';
import { checkBookingTransition, timesOverlap } from '../../shared/stateMachine.ts';
import type { BookingStatus } from '../../shared/types.ts';

const ALL_STATUSES: BookingStatus[] = ['Pending', 'Confirmed', 'Completed', 'Cancelled'];
const ALL_ACTIONS = ['confirm', 'cancel', 'complete'] as const;

describe('Booking state machine matrix', () => {
  it('permits only the exact documented transitions and actors', () => {
    const allowedCases = new Set([
      'Pending:confirm:interviewer',
      'Pending:cancel:student',
      'Pending:cancel:interviewer',
      'Confirmed:complete:interviewer',
      'Confirmed:cancel:student',
      'Confirmed:cancel:interviewer',
    ]);

    for (const status of ALL_STATUSES) {
      for (const action of ALL_ACTIONS) {
        for (const actorRole of ['student', 'interviewer', 'admin'] as const) {
          const result = checkBookingTransition({
            currentStatus: status,
            action,
            actorRole,
            isStudentOwner: actorRole === 'student',
            isInterviewerOwner: actorRole === 'interviewer',
          });
          const key = `${status}:${action}:${actorRole}`;
          expect(result.allowed, key).toBe(allowedCases.has(key));
        }
      }
    }
  });

  it('detects overlapping intervals accurately while allowing back-to-back sessions', () => {
    expect(timesOverlap('2026-12-25T10:00:00Z', '2026-12-25T11:00:00Z', '2026-12-25T10:30:00Z', '2026-12-25T11:30:00Z')).toBe(true);
    expect(timesOverlap('2026-12-25T10:00:00Z', '2026-12-25T11:00:00Z', '2026-12-25T11:00:00Z', '2026-12-25T12:00:00Z')).toBe(false);
    expect(timesOverlap('2026-12-25T10:00:00Z', '2026-12-25T11:00:00Z', '2026-12-25T09:00:00Z', '2026-12-25T10:00:00Z')).toBe(false);
  });
});
