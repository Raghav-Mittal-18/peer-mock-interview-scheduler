import { z } from 'zod';
import { BOOKING_STATUSES, DURATIONS, TOPICS } from './types.ts';

export const OBJECT_ID_REGEX = /^[a-f\d]{24}$/i;

export const COMMON_PASSWORDS = new Set([
  'password1234',
  'password12345',
  '123456789012',
  'qwertyuiopas',
  'letmein12345',
  'admin1234567',
  'welcome12345',
  'changeme1234',
  'iloveyou1234',
  'monkey123456',
  'dragon123456',
  'supersecret1',
  'passw0rd1234',
  'football1234',
]);

export function isStrongPassword(password: string): boolean {
  if (password.length < 12 || password.length > 128) return false;
  if (COMMON_PASSWORDS.has(password.toLowerCase())) return false;
  const hasUpper = /[A-Z]/.test(password);
  const hasLower = /[a-z]/.test(password);
  const hasDigit = /\d/.test(password);
  const hasSymbol = /[^A-Za-z0-9]/.test(password);
  return [hasUpper, hasLower, hasDigit, hasSymbol].filter(Boolean).length >= 3;
}

export function isSafeHttpUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export const idParamSchema = z
  .object({
    id: z.string().regex(OBJECT_ID_REGEX, 'Invalid identifier format'),
  })
  .strict();

export const passwordSchema = z
  .string()
  .min(12, 'Password must be at least 12 characters')
  .max(128, 'Password must be at most 128 characters')
  .refine(
    (value) => !COMMON_PASSWORDS.has(value.toLowerCase()),
    'Please choose a less common password',
  )
  .refine(
    (value) => isStrongPassword(value),
    'Password must mix at least three of: uppercase, lowercase, numbers, symbols',
  );

export const emailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .email('Enter a valid email address')
  .max(160, 'Email is too long');

export const registerSchema = z
  .object({
    name: z.string().trim().min(2, 'Name must be at least 2 characters').max(80),
    email: emailSchema,
    password: passwordSchema,
    role: z.enum(['student', 'interviewer'], {
      message: 'Role must be student or interviewer',
    }),
    bio: z.string().trim().max(400).optional(),
    specialties: z.array(z.enum(TOPICS)).max(4).optional(),
  })
  .strict();

export const setupAdminSchema = z
  .object({
    name: z.string().trim().min(2, 'Name must be at least 2 characters').max(80),
    email: emailSchema,
    password: passwordSchema,
  })
  .strict();

export const loginSchema = z
  .object({
    email: emailSchema,
    password: z.string().min(1, 'Password is required').max(128),
  })
  .strict();

export const optionalMeetingLinkSchema = z
  .union([
    z.literal(''),
    z.null(),
    z
      .string()
      .trim()
      .max(300)
      .refine((v) => isSafeHttpUrl(v), 'Meeting link must start with https:// or http://'),
  ])
  .optional()
  .transform((val) => {
    if (!val || val === '') return null;
    return val;
  });

export const createSlotSchema = z
  .object({
    title: z.string().trim().min(3, 'Title must be at least 3 characters').max(100),
    startTime: z
      .string()
      .datetime({ offset: true, message: 'Start time must be a valid ISO timestamp' }),
    durationMinutes: z
      .number()
      .int()
      .refine((v): v is (typeof DURATIONS)[number] => (DURATIONS as readonly number[]).includes(v), {
        message: 'Duration must be 30, 45, 60, or 90 minutes',
      }),
    topic: z.enum(TOPICS),
    meetingLink: optionalMeetingLinkSchema,
  })
  .strict();

export const updateSlotSchema = z
  .object({
    title: z.string().trim().min(3).max(100).optional(),
    startTime: z.string().datetime({ offset: true }).optional(),
    durationMinutes: z
      .number()
      .int()
      .refine((v): v is (typeof DURATIONS)[number] => (DURATIONS as readonly number[]).includes(v), {
        message: 'Duration must be 30, 45, 60, or 90 minutes',
      })
      .optional(),
    topic: z.enum(TOPICS).optional(),
    meetingLink: optionalMeetingLinkSchema,
  })
  .strict()
  .refine((data) => Object.keys(data).length > 0, {
    message: 'Provide at least one field to update',
  });

export const listSlotsQuerySchema = z
  .object({
    date: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, 'Date must be YYYY-MM-DD')
      .optional(),
    topic: z.enum(TOPICS).optional(),
    interviewerId: z.string().regex(OBJECT_ID_REGEX, 'Invalid interviewer ID').optional(),
    includeBooked: z.enum(['true', 'false']).optional(),
  })
  .strict();

export const createBookingSchema = z
  .object({
    slotId: z.string().regex(OBJECT_ID_REGEX, 'Invalid slot ID'),
    notes: z.string().trim().max(500).optional().default(''),
  })
  .strict();

export const cancelBookingSchema = z
  .object({
    reason: z.string().trim().max(300).optional(),
  })
  .strict();

export const listBookingsQuerySchema = z
  .object({
    status: z.enum(BOOKING_STATUSES).optional(),
  })
  .strict();

const scoreSchema = z.number().int().min(1).max(10);

export const createFeedbackSchema = z
  .object({
    scores: z
      .object({
        dsa: scoreSchema,
        communication: scoreSchema,
        projectKnowledge: scoreSchema,
      })
      .strict(),
    strengths: z
      .string()
      .trim()
      .min(10, 'Strengths must be at least 10 characters')
      .max(1500),
    improvements: z
      .string()
      .trim()
      .min(10, 'Improvements must be at least 10 characters')
      .max(1500),
    comments: z.string().trim().max(2000).optional().default(''),
  })
  .strict();

export const adminUsersQuerySchema = z
  .object({
    search: z.string().trim().max(100).optional(),
    role: z.enum(['student', 'interviewer', 'admin']).optional(),
    isActive: z.enum(['true', 'false']).optional(),
  })
  .strict();

export const adminUpdateUserSchema = z
  .object({
    isActive: z.boolean(),
  })
  .strict();

export function hasUnsafeMongoKey(value: unknown, depth = 0): boolean {
  if (depth > 8 || value === null || typeof value !== 'object') {
    return false;
  }
  if (Array.isArray(value)) {
    return value.some((item) => hasUnsafeMongoKey(item, depth + 1));
  }
  for (const [key, nested] of Object.entries(value as Record<string, unknown>)) {
    if (key.startsWith('$') || key.includes('.') || key === '__proto__' || key === 'constructor' || key === 'prototype') {
      return true;
    }
    if (hasUnsafeMongoKey(nested, depth + 1)) {
      return true;
    }
  }
  return false;
}
