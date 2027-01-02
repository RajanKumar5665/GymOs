import type {
  CoachingPayload,
  CoachingPlanInput,
  DietJournalEntry,
  DietJournalInput,
  ExerciseInput,
  FoodInput,
  PlanKind,
  TemplateAssignment,
  TrainingLogInput,
  WorkoutJournalInput,
} from '@gymos/shared';
import { isUniqueViolation, withTenant, type Db } from '../../db/sql';
import { displayIdentities } from '../../db/identity-display.repo';
import { branchScope, type TenantCtx } from '../../lib/context';
import { starterExercises, weeklyPlan, type WeeklyGoal } from './weekly';
import { addDays, diffDays, todayInTenant } from '../../lib/dates';
import { AppError, notFound } from '../../lib/errors';
import { membersService } from '../members/members.service';
import { audit } from '../platform/audit.repo';
import { coachingRepo as repo } from './coaching.repo';
import { starterFoods } from './food-catalog';

function checkDate(ctx: TenantCtx, date?: string) {
  const today = todayInTenant(ctx.timezone);
  if (date && date > today) throw new AppError('VALIDATION_FAILED', 'Choose today or an earlier date');
  return { date: date ?? today, today };
}

async function activePlan(db: Db, ctx: TenantCtx, member: string, kind: PlanKind, id: string, date: string) {
  const plan = await repo.lock(db, ctx.tenantId, member, kind, id);
  if (!plan || plan.archivedAt) throw notFound('Plan');
  if (date < plan.startsOn || date > plan.endsOn)
    throw new AppError('VALIDATION_FAILED', 'Choose a date within the plan period');
  return plan;
}

async function coachingMember(db: Db, ctx: TenantCtx, id: string) {
  const member = await membersService.getIn(db, ctx, id);
  if (ctx.kind === 'STAFF' && ctx.roleKey === 'TRAINER') {
    const { trainerId } = await repo.memberTrainer(db, ctx.tenantId, id);
    if (trainerId !== ctx.userId) throw notFound('Member');
  }
  return member;
}

export const coachingService = {
  eligibleMembers(ctx: TenantCtx, search: string) {
    return withTenant(ctx, (db) =>
      repo.eligibleMembers(db, ctx.tenantId, branchScope(ctx), ctx.roleKey === 'TRAINER' ? ctx.userId : null, search),
    );
  },
  trainers(ctx: TenantCtx, memberId: string) {
    return withTenant(ctx, async (db) => {
      const member = await coachingMember(db, ctx, memberId);
      const { trainerId } = await repo.memberTrainer(db, ctx.tenantId, memberId);
      const rows = await repo.branchTrainers(db, ctx.tenantId, member.homeBranchId);
      const people = await displayIdentities(
        db,
        rows.map((row) => row.identityId),
      );
      const trainers = rows
        .map((row) => ({
          id: row.id,
          fullName: people.get(row.identityId)?.fullName ?? 'Trainer',
        }))
        .sort((a, b) => a.fullName.localeCompare(b.fullName));
      return { trainerId, trainers };
    });
  },
  setTrainer(ctx: TenantCtx, memberId: string, trainerId: string | null) {
    return withTenant(ctx, async (db) => {
      const member = await coachingMember(db, ctx, memberId);
      if (
        trainerId &&
        (member.status === 'ARCHIVED' ||
          !(await repo.branchTrainers(db, ctx.tenantId, member.homeBranchId)).some(
            (trainer) => trainer.id === trainerId,
          ))
      ) {
        throw new AppError('VALIDATION_FAILED', 'Choose an active trainer for the member’s branch');
      }
      const before = await repo.memberTrainer(db, ctx.tenantId, memberId);
      if (before.trainerId === trainerId) return before;
      await repo.setTrainer(db, ctx.tenantId, memberId, trainerId);
      await audit(db, ctx.actor, {
        tenantId: ctx.tenantId,
        action: 'coaching.trainer.assign',
        entityType: 'member',
        entityId: memberId,
        before,
        after: { trainerId },
      });
      return { trainerId };
    });
  },
  exercises(ctx: TenantCtx) {
    return withTenant(ctx, async (db) => [...(await repo.exercises(db, ctx.tenantId, null)), ...starterExercises]);
  },
  addExercise(ctx: TenantCtx, input: ExerciseInput) {
    return withTenant(ctx, async (db) => {
      try {
        const exercise = await repo.addExercise(db, ctx.tenantId, input);
        await audit(db, ctx.actor, {
          tenantId: ctx.tenantId,
          action: 'exercise.create',
          entityType: 'exercise',
          entityId: exercise.id,
        });
        return exercise;
      } catch (error) {
        if (isUniqueViolation(error, 'exercise_library_name_idx'))
          throw new AppError('CONFLICT', 'This exercise already exists');
        throw error;
      }
    });
  },
  plans(ctx: TenantCtx, member: string, kind: PlanKind, date?: string) {
    return withTenant(ctx, async (db) => {
      if (ctx.kind === 'STAFF') await coachingMember(db, ctx, member);
      return repo.plans(db, ctx.tenantId, member, kind, ctx.kind === 'MEMBER' ? checkDate(ctx, date).date : null);
    });
  },
  startWeek(ctx: TenantCtx, member: string, kind: 'WORKOUT' | 'DIET', goal: WeeklyGoal) {
    return withTenant(ctx, async (db) => {
      const target = await coachingMember(db, ctx, member);
      if (target.status === 'ARCHIVED') throw new AppError('CONFLICT', 'This member is archived');
      const startsOn = todayInTenant(ctx.timezone);
      const current = await repo.activeWeek(db, ctx.tenantId, member, kind, startsOn);
      if (current) {
        if (current.goal !== goal)
          throw new AppError('CONFLICT', 'A different weekly plan is active. Archive it first or wait until it ends.');
        return { id: current.id, alreadyAssigned: true };
      }
      const personal = ctx.kind === 'MEMBER';
      const name =
        (goal === 'BEGINNER' ? 'Beginner' : goal === 'GAIN' ? 'Weight gain' : 'Weight loss') +
        (kind === 'DIET' ? ' · 7-day meal plan' : ' · 7-day workout');
      const details = { ...weeklyPlan(kind, goal), weeklyGoal: goal };
      const plan = await repo.create(
        db,
        ctx.tenantId,
        member,
        ctx.userId,
        { name, kind, startsOn, endsOn: addDays(startsOn, 6) },
        details,
        personal,
      );
      await audit(db, ctx.actor, {
        tenantId: ctx.tenantId,
        action: personal ? 'coaching.personal.create' : 'coaching.assign',
        entityType: 'coaching_plan',
        entityId: plan.id,
        after: { member, kind, goal },
      });
      return { ...plan, alreadyAssigned: false };
    });
  },
  create(ctx: TenantCtx, member: string, kind: PlanKind, input: CoachingPlanInput, replaces?: string) {
    if (input.kind !== kind) throw new AppError('VALIDATION_FAILED', 'Plan type does not match this route');
    return withTenant(ctx, async (db) => {
      const personal = ctx.kind === 'MEMBER';
      const target = await coachingMember(db, ctx, member);
      if (target.status === 'ARCHIVED') throw new AppError('CONFLICT', 'This member is archived');
      if (replaces) {
        const previous = await repo.lock(db, ctx.tenantId, member, kind, replaces);
        if (!previous || previous.archivedAt || previous.personal) throw notFound('Assigned plan');
        await repo.archive(db, ctx.tenantId, previous.id);
      }
      let details: CoachingPayload;
      if (input.kind === 'WORKOUT') {
        const library = new Map(
          (
            await repo.exercises(
              db,
              ctx.tenantId,
              input.exercises.map((item) => item.exerciseId),
            )
          ).map((item) => [item.id, item]),
        );
        for (const exercise of starterExercises) library.set(exercise.id, exercise);
        details = {
          kind: input.kind,
          exercises: input.exercises.map(({ exerciseId, ...entry }) => {
            const exercise = library.get(exerciseId);
            if (!exercise) throw notFound('Exercise');
            const { name, muscleGroup, instructions, videoUrl } = exercise;
            return { ...entry, exerciseId, name, muscleGroup, instructions, ...(videoUrl ? { videoUrl } : {}) };
          }),
        };
      } else if (input.kind === 'DIET') {
        details = { kind: input.kind, meals: input.meals, instructions: input.instructions };
      } else {
        details = {
          kind: input.kind,
          trainer: input.trainer,
          totalSessions: input.totalSessions,
          instructions: input.instructions,
        };
      }
      const plan = await repo.create(db, ctx.tenantId, member, ctx.userId, input, details, personal);
      await audit(db, ctx.actor, {
        tenantId: ctx.tenantId,
        action: replaces ? 'coaching.replace' : personal ? 'coaching.personal.create' : 'coaching.assign',
        entityType: 'coaching_plan',
        entityId: plan.id,
        after: { member, kind, ...(replaces ? { replaces } : {}) },
      });
      return plan;
    });
  },
  archive(ctx: TenantCtx, member: string, kind: PlanKind, id: string) {
    return withTenant(ctx, async (db) => {
      await coachingMember(db, ctx, member);
      const plan = await repo.lock(db, ctx.tenantId, member, kind, id);
      if (!plan || (ctx.kind === 'MEMBER' && !plan.personal)) throw notFound('Plan');
      if (plan.archivedAt) return;
      await repo.archive(db, ctx.tenantId, id);
      await audit(db, ctx.actor, {
        tenantId: ctx.tenantId,
        action: 'coaching.archive',
        entityType: 'coaching_plan',
        entityId: id,
      });
    });
  },
  async isBranchTrainer(db: Db, ctx: TenantCtx, branchId: string, trainerId: string) {
    return (await repo.branchTrainers(db, ctx.tenantId, branchId)).some((trainer) => trainer.id === trainerId);
  },
  async lockPack(db: Db, ctx: TenantCtx, member: string, id: string) {
    const plan = await repo.lock(db, ctx.tenantId, member, 'TRAINING', id);
    if (!plan || plan.archivedAt || plan.details.kind !== 'TRAINING') throw notFound('Training pack');
    return { ...plan, totalSessions: plan.details.totalSessions };
  },
  logTraining(ctx: TenantCtx, member: string, id: string, input: TrainingLogInput) {
    return withTenant(ctx, async (db) => {
      await coachingMember(db, ctx, member);
      return this.logTrainingIn(db, ctx, member, id, input);
    });
  },
  /** Uses one session of the pack, inside the caller's transaction. */
  async logTrainingIn(db: Db, ctx: TenantCtx, member: string, id: string, input: TrainingLogInput) {
    const plan = await this.lockPack(db, ctx, member, id);
    if (input.date < plan.startsOn || input.date > plan.endsOn || input.date > todayInTenant(ctx.timezone)) {
      throw new AppError('VALIDATION_FAILED', 'Use a completed date within the pack period');
    }
    const { count } = await repo.sessionCount(db, ctx.tenantId, id);
    if (count >= plan.totalSessions) throw new AppError('CONFLICT', 'All sessions have been used');
    const log = await repo.log(db, ctx.tenantId, id, ctx.userId, input);
    if (!log) throw new AppError('CONFLICT', 'A session has already been logged for this date');
    await audit(db, ctx.actor, {
      tenantId: ctx.tenantId,
      action: 'coaching.session.log',
      entityType: 'coaching_plan',
      entityId: id,
      after: { date: input.date },
    });
    return log;
  },
  foods(ctx: TenantCtx) {
    return withTenant(ctx, async (db) =>
      [...starterFoods, ...(await repo.foods(db, ctx.tenantId))].sort((a, b) => a.name.localeCompare(b.name)),
    );
  },
  addFood(ctx: TenantCtx, input: FoodInput) {
    return withTenant(ctx, async (db) => {
      try {
        const food = await repo.addFood(db, ctx.tenantId, input);
        return { ...input, ...food };
      } catch (error) {
        if (isUniqueViolation(error, 'coaching_foods_name_idx'))
          throw new AppError('CONFLICT', 'This food already exists');
        throw error;
      }
    });
  },
  templates(ctx: TenantCtx, kind: PlanKind) {
    return withTenant(ctx, (db) => repo.templates(db, ctx.tenantId, kind));
  },
  saveTemplate(ctx: TenantCtx, member: string, kind: PlanKind, id: string) {
    return withTenant(ctx, async (db) => {
      await coachingMember(db, ctx, member);
      const plan = await repo.lock(db, ctx.tenantId, member, kind, id);
      if (!plan || plan.archivedAt || plan.personal) throw notFound('Assigned plan');
      try {
        return await repo.saveTemplate(db, ctx.tenantId, plan);
      } catch (error) {
        if (isUniqueViolation(error, 'coaching_templates_name_idx'))
          throw new AppError('CONFLICT', 'A template with this name already exists');
        throw error;
      }
    });
  },
  deleteTemplate(ctx: TenantCtx, kind: PlanKind, id: string) {
    return withTenant(ctx, async (db) => {
      if (!(await repo.deleteTemplate(db, ctx.tenantId, kind, id))) throw notFound('Template');
      return { deleted: true };
    });
  },
  assignTemplate(ctx: TenantCtx, kind: PlanKind, id: string, input: TemplateAssignment) {
    return withTenant(ctx, async (db) => {
      const template = await repo.template(db, ctx.tenantId, kind, id);
      if (!template) throw notFound('Template');
      for (const member of input.memberIds) {
        const target = await coachingMember(db, ctx, member);
        if (target.status === 'ARCHIVED') throw new AppError('CONFLICT', 'An archived member was selected');
      }
      let assigned = 0;
      for (const member of [...input.memberIds].sort()) {
        const plan = await repo.assignTemplate(db, ctx.tenantId, member, ctx.userId, template, input);
        if (!plan) continue;
        assigned++;
        await audit(db, ctx.actor, {
          tenantId: ctx.tenantId,
          action: 'coaching.assign',
          entityType: 'coaching_plan',
          entityId: plan.id,
          after: { member, kind, templateId: template.id },
        });
      }
      return { assigned, alreadyAssigned: input.memberIds.length - assigned };
    });
  },
  journal<T>(ctx: TenantCtx, member: string, kind: PlanKind, requested?: string) {
    const days = checkDate(ctx, requested);
    return withTenant(ctx, async (db) => {
      if (ctx.kind === 'STAFF') await coachingMember(db, ctx, member);
      return { ...days, entries: await repo.journal<T>(db, ctx.tenantId, member, kind, days.date) };
    });
  },
  saveWorkout(ctx: TenantCtx, member: string, input: WorkoutJournalInput) {
    checkDate(ctx, input.date);
    return withTenant(ctx, async (db) => {
      const plan = await activePlan(db, ctx, member, 'WORKOUT', input.planId, input.date);
      const exercise = plan.details.kind === 'WORKOUT' && plan.details.exercises[input.exercise];
      if (!exercise || input.set > exercise.sets) throw new AppError('VALIDATION_FAILED', 'Choose a set in the plan');
      if ('weeklyGoal' in plan.details && exercise.day !== (diffDays(plan.startsOn, input.date) % 7) + 1)
        throw new AppError('VALIDATION_FAILED', 'Choose an exercise scheduled for this date');
      return repo.saveEntry(
        db,
        ctx.tenantId,
        member,
        'WORKOUT',
        input.date,
        [input.planId, input.exercise, input.set].join(':'),
        { ...input, exerciseName: exercise.name },
      );
    });
  },
  saveDiet(ctx: TenantCtx, member: string, input: DietJournalInput) {
    checkDate(ctx, input.date);
    return withTenant(ctx, async (db) => {
      if (input.kind === 'MEAL') {
        const plan = await activePlan(db, ctx, member, 'DIET', input.planId, input.date);
        const meal = plan.details.kind === 'DIET' && plan.details.meals[input.meal];
        if (!meal) throw notFound('Meal');
        if (meal.day && meal.day !== (diffDays(plan.startsOn, input.date) % 7) + 1)
          throw new AppError('VALIDATION_FAILED', 'Choose a meal scheduled for this date');
        return repo.saveEntry<DietJournalEntry>(
          db,
          ctx.tenantId,
          member,
          'DIET',
          input.date,
          input.planId + ':' + input.meal,
          { ...input, mealName: meal.name },
        );
      }
      if (input.kind === 'FOOD') {
        const food =
          starterFoods.find(({ id }) => id === input.foodId) ?? (await repo.foods(db, ctx.tenantId, input.foodId))[0];
        if (!food) throw notFound('Food');
        return repo.saveEntry<DietJournalEntry>(db, ctx.tenantId, member, 'DIET', input.date, input.foodId, {
          ...input,
          food,
        });
      }
      return repo.saveEntry<DietJournalEntry>(db, ctx.tenantId, member, 'DIET', input.date, 'water', input);
    });
  },
};
