import { Router, type Request, type Response } from 'express';
import { IdParam, MeasurementInput } from '@gymos/shared';
import { tenantCtx } from '../../lib/context';
import { created, ok, p, validate } from '../../lib/http';
import { requireModule, requirePermission, requireStaff } from '../../middleware/auth';
import { progressService } from './progress.service';

/** Mounted at /gym – staff view/record a member's measurements. */
export const progressRouter = Router();
// Mounted at /gym alongside other routers → guards are per-route, never router.use().
const gate = [requireStaff, requireModule('progress')];
progressRouter.get(
  '/members/:id/measurements',
  ...gate,
  requirePermission('members.read'),
  validate({ params: IdParam }),
  async (req: Request, res: Response) => {
    ok(res, await progressService.list(tenantCtx(req), p<{ id: string }>(req).id));
  },
);
progressRouter.post(
  '/members/:id/measurements',
  ...gate,
  requirePermission('measurements.write'),
  validate({ params: IdParam, body: MeasurementInput }),
  async (req: Request, res: Response) => {
    created(res, await progressService.add(tenantCtx(req), p<{ id: string }>(req).id, req.body));
  },
);
