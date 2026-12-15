import { z } from 'zod';
import { isoDate, uuid } from './schemas';

const name = z.string().trim().min(2).max(120);
const instructions = z.string().trim().max(1000).default('');
export const ExerciseInput = z.strictObject({
  name,
  muscleGroup: name,
  instructions,
  videoUrl: z
    .url({ protocol: /^https$/ })
    .max(500)
    .optional(),
});
export type ExerciseInput = z.infer<typeof ExerciseInput>;
export interface Exercise extends Omit<ExerciseInput, 'videoUrl'> {
  id: string;
  videoUrl?: string | null;
}

const base = {
  name,
  startsOn: isoDate,
  endsOn: isoDate,
};
export const CoachingPlanInput = z
  .discriminatedUnion('kind', [
    z.strictObject({
      ...base,
      kind: z.literal('WORKOUT'),
      exercises: z
        .array(
          z.strictObject({
            exerciseId: uuid,
            sets: z.number().int().min(1).max(20),
            reps: z.number().int().min(1).max(500),
            day: z.number().int().min(1).max(7),
            notes: instructions,
          }),
        )
        .min(1)
        .max(40),
    }),
    z.strictObject({
      ...base,
      kind: z.literal('DIET'),
      meals: z
        .array(
          z.strictObject({
            name,
            day: z.number().int().min(1).max(7).optional(),
            foods: z.string().trim().min(2).max(500),
            kcal: z.number().min(0).max(3500),
            proteinG: z.number().min(0).max(300),
            carbsG: z.number().min(0).max(800).optional(),
            fatG: z.number().min(0).max(400).optional(),
          }),
        )
        .min(1)
        .max(28),
      instructions,
    }),
    z.strictObject({
      ...base,
      kind: z.literal('TRAINING'),
      trainer: name,
      totalSessions: z.number().int().min(1).max(100),
      instructions,
    }),
  ])
  .refine((plan) => plan.startsOn <= plan.endsOn, { path: ['endsOn'], message: 'End date must follow start date' });
export type CoachingPlanInput = z.infer<typeof CoachingPlanInput>;
export type PlanKind = CoachingPlanInput['kind'];
export const TrainingLogInput = z.strictObject({ date: isoDate, notes: instructions });
export type TrainingLogInput = z.infer<typeof TrainingLogInput>;

export type CoachingPayload =
  | {
      kind: 'WORKOUT';
      exercises: {
        exerciseId?: string;
        name: string;
        muscleGroup: string;
        instructions: string;
        day: number;
        sets: number;
        reps: number;
        notes: string;
        videoUrl?: string;
      }[];
    }
  | { kind: 'DIET'; meals: Extract<CoachingPlanInput, { kind: 'DIET' }>['meals']; instructions: string }
  | { kind: 'TRAINING'; trainer: string; totalSessions: number; instructions: string };

export interface CoachingPlan {
  id: string;
  kind: PlanKind;
  name: string;
  startsOn: string;
  endsOn: string;
  details: CoachingPayload;
  usedSessions: number;
  personal?: boolean;
}
export interface TrainingLog extends TrainingLogInput {
  id: string;
}

export const FoodInput = z.strictObject({
  name,
  serving: z.string().trim().min(2).max(80),
  kcal: z.number().min(0).max(3500),
  proteinG: z.number().min(0).max(300),
  carbsG: z.number().min(0).max(800),
  fatG: z.number().min(0).max(400),
});
export type FoodInput = z.infer<typeof FoodInput>;
export interface CoachingFood extends FoodInput {
  id: string;
}

export const TemplateAssignment = z
  .strictObject({
    memberIds: z
      .array(uuid)
      .min(1)
      .max(50)
      .refine((ids) => new Set(ids).size === ids.length),
    startsOn: isoDate,
    endsOn: isoDate,
  })
  .refine((plan) => plan.startsOn <= plan.endsOn, { path: ['endsOn'], message: 'End date must follow start date' });
export type TemplateAssignment = z.infer<typeof TemplateAssignment>;
export type CoachingTemplate = Pick<CoachingPlan, 'id' | 'name' | 'details'>;

export const JournalQuery = z.strictObject({ date: isoDate.optional() });
export const WorkoutJournalInput = z.strictObject({
  date: isoDate,
  planId: uuid,
  exercise: z.number().int().min(0).max(39),
  set: z.number().int().min(1).max(20),
  reps: z.number().int().min(0).max(500),
  weightKg: z.number().min(0).max(2000),
});
export const DietJournalInput = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('MEAL'),
    date: isoDate,
    planId: uuid,
    meal: z.number().int().min(0).max(27),
    eaten: z.boolean(),
  }),
  z.strictObject({ kind: z.literal('FOOD'), date: isoDate, foodId: uuid, servings: z.number().min(0).max(30) }),
  z.strictObject({ kind: z.literal('WATER'), date: isoDate, ml: z.number().int().min(0).max(10000) }),
]);
export type WorkoutJournalInput = z.infer<typeof WorkoutJournalInput>;
export type DietJournalInput = z.infer<typeof DietJournalInput>;
export type DietJournalEntry =
  | Extract<DietJournalInput, { kind: 'WATER' }>
  | (Extract<DietJournalInput, { kind: 'MEAL' }> & { mealName: string })
  | (Extract<DietJournalInput, { kind: 'FOOD' }> & { food: CoachingFood });
export interface WorkoutJournalEntry extends WorkoutJournalInput {
  exerciseName: string;
}
export interface CoachingJournal<T> {
  date: string;
  today: string;
  entries: T[];
}
export interface CoachingMember {
  id: string;
  fullName: string;
  phone: string;
  memberCode: string;
}
export interface TrainerAssignment {
  trainerId: string | null;
  trainers: { id: string; fullName: string }[];
}
