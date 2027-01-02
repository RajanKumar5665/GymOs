import { z } from 'zod';
import { isoDate, uuid } from './schemas';

export const TrainingBookingInput = z.strictObject({
  memberId: uuid,
  planId: uuid,
  trainerId: uuid,
  startsAt: z.iso.datetime({ offset: true }),
  minutes: z.number().int().min(15).max(240),
});
export type TrainingBookingInput = z.infer<typeof TrainingBookingInput>;
export const TrainingBookingOutcome = z.strictObject({ status: z.enum(['COMPLETED', 'CANCELLED', 'NO_SHOW']) });
export type TrainingBookingOutcome = z.infer<typeof TrainingBookingOutcome>;
export const TrainingPeriod = z
  .object({ from: isoDate, to: isoDate })
  .refine((v) => v.from <= v.to && Date.parse(v.to) - Date.parse(v.from) <= 92 * 86_400_000, {
    path: ['to'],
    message: 'Choose a period of up to three months',
  });
export type TrainingPeriod = z.infer<typeof TrainingPeriod>;
export const TrainerRateInput = z.strictObject({ sessionPaise: z.number().int().min(0).max(10_000_000) });

export interface TrainingBooking {
  id: string;
  planId: string;
  planName: string;
  memberId: string;
  memberName: string;
  trainerId: string;
  trainerName: string;
  startsAt: string;
  endsAt: string;
  status: 'BOOKED' | TrainingBookingOutcome['status'];
  commissionPaise: number;
}
export interface TrainerEarning {
  trainerId: string;
  trainerName: string;
  sessionPaise: number;
  completed: number;
  earnedPaise: number;
}
export interface TrainingDiary {
  bookings: TrainingBooking[];
  trainers: TrainerEarning[];
}
export type MemberTrainingBooking = Omit<TrainingBooking, 'commissionPaise' | 'memberId' | 'memberName'>;

export const ChallengeInput = z
  .strictObject({
    name: z.string().trim().min(3).max(100),
    startsOn: isoDate,
    endsOn: isoDate,
    targetVisits: z.number().int().min(1).max(366),
  })
  .refine((v) => v.endsOn >= v.startsOn, { path: ['endsOn'], message: 'End date must follow start date' })
  .refine((v) => v.targetVisits <= (Date.parse(v.endsOn) - Date.parse(v.startsOn)) / 86_400_000 + 1, {
    path: ['targetVisits'],
    message: 'Visits are counted once a day, so the target cannot exceed the number of days',
  });
export type ChallengeInput = z.infer<typeof ChallengeInput>;
export interface Challenge extends ChallengeInput {
  id: string;
}
export interface ChallengeRank {
  memberId: string;
  name: string;
  visits: number;
  rank: number;
}
export interface MemberChallenge extends Challenge {
  myVisits: number;
  myRank: number | null;
  leaders: { name: string; visits: number; rank: number; me: boolean }[];
}
