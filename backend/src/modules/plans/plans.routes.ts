import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { IdParam, MembershipPlanInput } from '@gymos/shared';
import { tenantCtx } from '../../lib/context';
import { created, ok, p, q, validate } from '../../lib/http';
import { requireModule, requirePermission, requireStaff } from '../../middleware/auth';
import { plansService } from './plans.service';

const controller = {
  async list(req: Request, res: Response) {
    ok(res, await plansService.list(tenantCtx(req), q<{ active?: boolean }>(req).active ?? false));
  },
  async create(req: Request, res: Response) {
    created(res, await plansService.create(tenantCtx(req), req.body));
  },
  async update(req: Request, res: Response) {
    ok(res, await plansService.update(tenantCtx(req), p<{ id: string }>(req).id, req.body));
  },
};

export const plansRouter = Router();
plansRouter.use(requireStaff, requireModule('memberships'));
plansRouter.get(
  '/',
  requirePermission('members.read', 'plans.manage'),
  validate({ query: z.object({ active: z.stringbool().optional() }) }),
  controller.list,
);
plansRouter.post('/', requirePermission('plans.manage'), validate({ body: MembershipPlanInput }), controller.create);
plansRouter.put(
  '/:id',
  requirePermission('plans.manage'),
  validate({ params: IdParam, body: MembershipPlanInput }),
  controller.update,
);
