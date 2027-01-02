import { Router } from 'express';
import { ChallengeInput, IdParam } from '@gymos/shared';
import { tenantCtx } from '../../lib/context';
import { created, ok, p, validate } from '../../lib/http';
import { requireMember, requireModule, requirePermission, requireStaff } from '../../middleware/auth';
import { challengesService as service } from './challenges.service';

type Id = { id: string };
export const staffChallengesRouter = Router();
staffChallengesRouter.use(requireStaff, requireModule('engagement'), requirePermission('campaigns.manage'));
staffChallengesRouter.get('/', async (req, res) => ok(res, await service.list(tenantCtx(req))));
staffChallengesRouter.post('/', validate({ body: ChallengeInput }), async (req, res) => {
  created(res, await service.create(tenantCtx(req), req.body));
});
staffChallengesRouter.get('/:id/leaderboard', validate({ params: IdParam }), async (req, res) => {
  ok(res, await service.leaderboard(tenantCtx(req), p<Id>(req).id));
});
staffChallengesRouter.post('/:id/archive', validate({ params: IdParam }), async (req, res) => {
  await service.archive(tenantCtx(req), p<Id>(req).id);
  ok(res, { archived: true });
});

export const memberChallengesRouter = Router();
memberChallengesRouter.get('/', requireMember, requireModule('engagement'), async (req, res) => {
  ok(res, await service.mine(tenantCtx(req)));
});
