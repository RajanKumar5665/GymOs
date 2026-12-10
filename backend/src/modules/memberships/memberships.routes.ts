import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { AssignMembershipInput, CancelMembershipInput, CouponCode, FreezeInput, IdParam, uuid } from '@gymos/shared';
import { tenantCtx } from '../../lib/context';
import { created, ok, p, q, validate } from '../../lib/http';
import { requireModule, requirePermission, requireStaff } from '../../middleware/auth';
import { membershipsService } from './memberships.service';

type Id = { id: string };
const idemKey = (req: Request) => (req.headers['idempotency-key'] as string | undefined)?.slice(0, 100) ?? null;

const controller = {
  async listForMember(req: Request, res: Response) {
    ok(res, await membershipsService.listForMember(tenantCtx(req), p<Id>(req).id));
  },
  async assign(req: Request, res: Response) {
    created(res, await membershipsService.assign(tenantCtx(req), p<Id>(req).id, req.body, idemKey(req)));
  },
  async freeze(req: Request, res: Response) {
    ok(res, await membershipsService.freeze(tenantCtx(req), p<Id>(req).id, req.body));
  },
  async unfreeze(req: Request, res: Response) {
    ok(res, await membershipsService.unfreeze(tenantCtx(req), p<Id>(req).id));
  },
  async cancel(req: Request, res: Response) {
    ok(res, await membershipsService.cancel(tenantCtx(req), p<Id>(req).id, req.body.reason));
  },
};

/** Mounted at /gym. */
export const membershipsRouter = Router();
// Mounted at /gym alongside other routers → guards are per-route, never router.use().
const gate = [requireStaff, requireModule('memberships')];
membershipsRouter.get(
  '/members/:id/coupon-quote',
  ...gate,
  requireModule('coupons'),
  requirePermission('memberships.write'),
  validate({ params: IdParam, query: z.object({ planId: uuid, code: CouponCode }) }),
  async (req, res) => {
    const { planId, code } = q<{ planId: string; code: string }>(req);
    ok(res, await membershipsService.quoteCoupon(tenantCtx(req), p<Id>(req).id, planId, code));
  },
);
membershipsRouter.get(
  '/members/:id/memberships',
  ...gate,
  requirePermission('members.read'),
  validate({ params: IdParam }),
  controller.listForMember,
);
membershipsRouter.post(
  '/members/:id/memberships',
  ...gate,
  requirePermission('memberships.write'),
  validate({ params: IdParam, body: AssignMembershipInput }),
  controller.assign,
);
membershipsRouter.post(
  '/memberships/:id/freeze',
  ...gate,
  requirePermission('memberships.write'),
  validate({ params: IdParam, body: FreezeInput }),
  controller.freeze,
);
membershipsRouter.post(
  '/memberships/:id/unfreeze',
  ...gate,
  requirePermission('memberships.write'),
  validate({ params: IdParam }),
  controller.unfreeze,
);
membershipsRouter.post(
  '/memberships/:id/cancel',
  ...gate,
  requirePermission('memberships.write'),
  validate({ params: IdParam, body: CancelMembershipInput }),
  controller.cancel,
);
