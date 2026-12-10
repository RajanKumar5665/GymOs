import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { IdParam, StaffInviteInput } from '@gymos/shared';
import { tenantCtx } from '../../lib/context';
import { created, ok, p, validate } from '../../lib/http';
import { requireModule, requirePermission, requireStaff } from '../../middleware/auth';
import { staffService } from './staff.service';

const controller = {
  async list(req: Request, res: Response) {
    ok(res, await staffService.list(tenantCtx(req)));
  },
  async invite(req: Request, res: Response) {
    created(res, await staffService.invite(tenantCtx(req), req.body));
  },
  async setStatus(req: Request, res: Response) {
    ok(res, await staffService.setStatus(tenantCtx(req), p<{ id: string }>(req).id, req.body.status));
  },
};

export const staffRouter = Router();
staffRouter.use(requireStaff, requireModule('staff'));
staffRouter.get('/', requirePermission('staff.manage'), controller.list);
staffRouter.post(
  '/invitations',
  requirePermission('staff.manage'),
  validate({ body: StaffInviteInput }),
  controller.invite,
);
staffRouter.post(
  '/:id/status',
  requirePermission('staff.manage'),
  validate({ params: IdParam, body: z.object({ status: z.enum(['ACTIVE', 'DISABLED']) }) }),
  controller.setStatus,
);
