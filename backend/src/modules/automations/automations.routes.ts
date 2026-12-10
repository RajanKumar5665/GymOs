import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { IdParam } from '@gymos/shared';
import { tenantCtx } from '../../lib/context';
import { ok, p, validate } from '../../lib/http';
import { requireModule, requirePermission, requireStaff } from '../../middleware/auth';
import { automationsService } from './automations.service';

const RuleUpdate = z.object({
  isEnabled: z.boolean(),
  channel: z.enum(['WHATSAPP', 'SMS', 'EMAIL', 'PUSH']),
  params: z.record(z.string(), z.number().int().min(0).max(365)).default({}),
});

export const automationsRouter = Router();
automationsRouter.use(requireStaff, requireModule('automations'));
automationsRouter.get('/', requirePermission('automations.manage'), async (req: Request, res: Response) => {
  ok(res, await automationsService.list(tenantCtx(req)));
});
automationsRouter.put(
  '/:id',
  requirePermission('automations.manage'),
  validate({ params: IdParam, body: RuleUpdate }),
  async (req: Request, res: Response) => {
    ok(res, await automationsService.update(tenantCtx(req), p<{ id: string }>(req).id, req.body));
  },
);
