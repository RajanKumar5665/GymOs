import { z } from 'zod';
import { isoDate, uuid } from './schemas';

export const ClassInput = z
  .strictObject({
    branchId: uuid,
    name: z.string().trim().min(2).max(100),
    startsAt: z.iso.datetime({ offset: true }),
    endsAt: z.iso.datetime({ offset: true }),
    capacity: z.number().int().min(1).max(250),
  })
  .refine((value) => Date.parse(value.endsAt) > Date.parse(value.startsAt), {
    path: ['endsAt'],
    message: 'End time must follow the start time',
  });
export type ClassInput = z.infer<typeof ClassInput>;
export type BookingState = 'BOOKED' | 'WAITLISTED';
export interface ClassReservation {
  memberId: string;
  fullName: string;
  memberCode: string;
  status: BookingState;
  attendance: ClassAttendance | null;
}
export const ClassAttendanceInput = z.strictObject({
  memberId: uuid,
  attendance: z.enum(['ATTENDED', 'NO_SHOW']).nullable(),
});
export type ClassAttendance = 'ATTENDED' | 'NO_SHOW';
export const ClassListQuery = z.object({ view: z.enum(['upcoming', 'past']).default('upcoming') });
export type ClassListQuery = z.infer<typeof ClassListQuery>;

export interface ClassSession {
  id: string;
  branchId: string;
  branchName: string;
  name: string;
  startsAt: string;
  endsAt: string;
  capacity: number;
  cancelledAt: string | null;
  bookedCount: number;
  waitlistCount: number;
  attendedCount: number;
  myBooking: BookingState | null;
}

export const EXPENSE_CATEGORIES = [
  'RENT',
  'UTILITIES',
  'PAYROLL',
  'EQUIPMENT',
  'SUPPLIES',
  'MARKETING',
  'OTHER',
] as const;
export const ExpenseInput = z.strictObject({
  branchId: uuid,
  occurredOn: isoDate,
  category: z.enum(EXPENSE_CATEGORIES),
  description: z.string().trim().min(2).max(200),
  amountPaise: z.number().int().min(1).max(100_000_000_000),
});
export type ExpenseInput = z.infer<typeof ExpenseInput>;
export const ExpensePeriod = z
  .strictObject({ from: isoDate, to: isoDate })
  .refine((value) => value.from <= value.to && Date.parse(value.to) - Date.parse(value.from) <= 366 * 86_400_000, {
    path: ['to'],
    message: 'Select a period of up to one year',
  });
export type ExpensePeriod = z.infer<typeof ExpensePeriod>;
export const ExpenseVoidInput = z.strictObject({ reason: z.string().trim().min(3).max(200) });
export interface Expense extends ExpenseInput {
  id: string;
  branchName: string;
  voidedAt: string | null;
  voidReason: string | null;
}
export interface ExpenseLedger {
  entries: Expense[];
  totalPaise: number;
  count: number;
}

export const FeedbackInput = z.strictObject({
  score: z.number().int().min(0).max(10),
  comment: z.string().trim().max(1000).default(''),
});
export type FeedbackInput = z.infer<typeof FeedbackInput>;
export interface MemberFeedback extends FeedbackInput {
  updatedAt: string;
}
export interface FeedbackSummary {
  responses: MemberFeedback[];
  total: number;
  promoters: number;
  passives: number;
  detractors: number;
  nps: number | null;
}
