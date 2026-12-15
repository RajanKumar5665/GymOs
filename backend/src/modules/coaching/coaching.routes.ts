import { Router } from 'express';
import { z } from 'zod';
import {
  CoachingPlanInput,
  DietJournalInput,
  ExerciseInput,
  FoodInput,
  JournalQuery,
  TemplateAssignment,
  TrainingLogInput,
  WorkoutJournalInput,
  uuid,
} from '@gymos/shared';
import { tenantCtx } from '../../lib/context';
import { created, ok, p, q, validate } from '../../lib/http';
import { requireMember, requireModule, requirePermission, requireStaff } from '../../middleware/auth';
import { weeklyGoals } from './weekly';
import { coachingService as service } from './coaching.service';

const MemberParam = z.object({ memberId: uuid });
const PlanParam = MemberParam.extend({ id: uuid });
const IdParam = z.object({ id: uuid });
type Member = z.infer<typeof MemberParam>;
type Plan = z.infer<typeof PlanParam>;

export const staffCoachingRouter = Router();
export const memberCoachingRouter = Router();
const staff = [requireStaff, requirePermission('coaching.manage')];
const access = [...staff, requireModule('members')];
const trainerManagement = [...access, requirePermission('members.write')];
staffCoachingRouter.get(
  '/members',
  ...access,
  validate({
    query: z.strictObject({
      q: z.string().trim().max(120).default(''),
    }),
  }),
  async (req, res) => {
    ok(res, await service.eligibleMembers(tenantCtx(req), q<{ q: string }>(req).q));
  },
);
staffCoachingRouter.get(
  '/members/:memberId/trainer',
  ...trainerManagement,
  validate({ params: MemberParam }),
  async (req, res) => {
    ok(res, await service.trainers(tenantCtx(req), p<Member>(req).memberId));
  },
);
staffCoachingRouter.put(
  '/members/:memberId/trainer',
  ...trainerManagement,
  validate({
    params: MemberParam,
    body: z.strictObject({ trainerId: uuid.nullable() }),
  }),
  async (req, res) => {
    ok(res, await service.setTrainer(tenantCtx(req), p<Member>(req).memberId, req.body.trainerId));
  },
);
staffCoachingRouter.get('/workouts/exercises', ...staff, requireModule('workouts'), async (req, res) => {
  ok(res, await service.exercises(tenantCtx(req)));
});
staffCoachingRouter.post(
  '/workouts/exercises',
  ...staff,
  requireModule('workouts'),
  validate({ body: ExerciseInput }),
  async (req, res) => {
    created(res, await service.addExercise(tenantCtx(req), req.body));
  },
);
staffCoachingRouter.get('/diet/foods', ...staff, requireModule('diet'), async (req, res) => {
  ok(res, await service.foods(tenantCtx(req)));
});
staffCoachingRouter.post(
  '/diet/foods',
  ...staff,
  requireModule('diet'),
  validate({ body: FoodInput }),
  async (req, res) => {
    created(res, await service.addFood(tenantCtx(req), req.body));
  },
);
memberCoachingRouter.get('/workouts/exercises', requireMember, requireModule('workouts'), async (req, res) => {
  ok(res, await service.exercises(tenantCtx(req)));
});
memberCoachingRouter.get('/diet/foods', requireMember, requireModule('diet'), async (req, res) => {
  ok(res, await service.foods(tenantCtx(req)));
});
memberCoachingRouter.post(
  '/workouts',
  requireMember,
  requireModule('workouts'),
  validate({ body: CoachingPlanInput }),
  async (req, res) => {
    const ctx = tenantCtx(req);
    created(res, await service.create(ctx, ctx.memberId!, 'WORKOUT', req.body));
  },
);
memberCoachingRouter.post(
  '/workouts/:id/archive',
  requireMember,
  requireModule('workouts'),
  validate({ params: IdParam }),
  async (req, res) => {
    const ctx = tenantCtx(req);
    await service.archive(ctx, ctx.memberId!, 'WORKOUT', p<{ id: string }>(req).id);
    ok(res, { archived: true });
  },
);

for (const [module, kind] of [
  ['workouts', 'WORKOUT'],
  ['diet', 'DIET'],
  ['training', 'TRAINING'],
] as const) {
  const path = '/' + module + '/members/:memberId';
  const gate = [...staff, requireModule(module)];
  staffCoachingRouter.get(path, ...gate, validate({ params: MemberParam }), async (req, res) => {
    ok(res, await service.plans(tenantCtx(req), p<Member>(req).memberId, kind));
  });
  staffCoachingRouter.post(
    path,
    ...gate,
    validate({ params: MemberParam, body: CoachingPlanInput }),
    async (req, res) => {
      created(res, await service.create(tenantCtx(req), p<Member>(req).memberId, kind, req.body));
    },
  );
  staffCoachingRouter.post(path + '/:id/archive', ...gate, validate({ params: PlanParam }), async (req, res) => {
    const { id, memberId } = p<Plan>(req);
    await service.archive(tenantCtx(req), memberId, kind, id);
    ok(res, { archived: true });
  });
  memberCoachingRouter.get(
    '/' + module,
    requireMember,
    requireModule(module),
    validate({ query: JournalQuery }),
    async (req, res) => {
      ok(res, await service.plans(tenantCtx(req), req.user!.memberId!, kind, q<{ date?: string }>(req).date));
    },
  );
  if (kind === 'TRAINING') continue;
  const weeklyBody = z.strictObject({ goal: z.enum(weeklyGoals) });
  staffCoachingRouter.post(
    path + '/weekly',
    ...gate,
    validate({ params: MemberParam, body: weeklyBody }),
    async (req, res) => {
      created(res, await service.startWeek(tenantCtx(req), p<Member>(req).memberId, kind, req.body.goal));
    },
  );
  memberCoachingRouter.post(
    '/' + module + '/weekly',
    requireMember,
    requireModule(module),
    validate({ body: weeklyBody }),
    async (req, res) => {
      const ctx = tenantCtx(req);
      created(res, await service.startWeek(ctx, ctx.memberId!, kind, req.body.goal));
    },
  );
  if (kind === 'DIET')
    memberCoachingRouter.post(
      '/diet/:id/archive',
      requireMember,
      requireModule('diet'),
      validate({ params: IdParam }),
      async (req, res) => {
        const ctx = tenantCtx(req);
        await service.archive(ctx, ctx.memberId!, 'DIET', p<{ id: string }>(req).id);
        ok(res, { archived: true });
      },
    );
  staffCoachingRouter.put(
    path + '/:id',
    ...gate,
    validate({ params: PlanParam, body: CoachingPlanInput }),
    async (req, res) => {
      const { id, memberId } = p<Plan>(req);
      created(res, await service.create(tenantCtx(req), memberId, kind, req.body, id));
    },
  );
  staffCoachingRouter.get('/' + module + '/templates', ...gate, async (req, res) => {
    ok(res, await service.templates(tenantCtx(req), kind));
  });
  staffCoachingRouter.post(path + '/:id/template', ...gate, validate({ params: PlanParam }), async (req, res) => {
    const { memberId, id } = p<Plan>(req);
    created(res, await service.saveTemplate(tenantCtx(req), memberId, kind, id));
  });
  staffCoachingRouter.post(
    '/' + module + '/templates/:id/assign',
    ...gate,
    validate({ params: IdParam, body: TemplateAssignment }),
    async (req, res) => {
      created(res, await service.assignTemplate(tenantCtx(req), kind, p<{ id: string }>(req).id, req.body));
    },
  );
  staffCoachingRouter.delete(
    '/' + module + '/templates/:id',
    ...gate,
    validate({ params: IdParam }),
    async (req, res) => {
      ok(res, await service.deleteTemplate(tenantCtx(req), kind, p<{ id: string }>(req).id));
    },
  );
  staffCoachingRouter.get(
    path + '/journal',
    ...gate,
    validate({ params: MemberParam, query: JournalQuery }),
    async (req, res) => {
      ok(res, await service.journal(tenantCtx(req), p<Member>(req).memberId, kind, q<{ date?: string }>(req).date));
    },
  );
  const memberGate = [requireMember, requireModule(module)];
  memberCoachingRouter.get(
    '/' + module + '/journal',
    ...memberGate,
    validate({ query: JournalQuery }),
    async (req, res) => {
      const ctx = tenantCtx(req);
      ok(res, await service.journal(ctx, ctx.memberId!, kind, q<{ date?: string }>(req).date));
    },
  );
  const journalSchema = kind === 'WORKOUT' ? WorkoutJournalInput : DietJournalInput;
  memberCoachingRouter.put(
    '/' + module + '/journal',
    ...memberGate,
    validate({ body: journalSchema }),
    async (req, res) => {
      const ctx = tenantCtx(req);
      const entry =
        kind === 'WORKOUT'
          ? await service.saveWorkout(ctx, ctx.memberId!, req.body)
          : await service.saveDiet(ctx, ctx.memberId!, req.body);
      ok(res, entry);
    },
  );
}

staffCoachingRouter.post(
  '/training/members/:memberId/:id/sessions',
  ...staff,
  requireModule('training'),
  validate({ params: PlanParam, body: TrainingLogInput }),
  async (req, res) => {
    const { id, memberId } = p<Plan>(req);
    created(res, await service.logTraining(tenantCtx(req), memberId, id, req.body));
  },
);
