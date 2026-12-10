import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { withTenant } from '../../db/sql';
import { tenantCtx } from '../../lib/context';
import { ok, validate } from '../../lib/http';
import { requireModule, requirePermission, requireStaff } from '../../middleware/auth';
import { audit } from '../platform/audit.repo';
import { settingsRepo } from './settings.repo';

const SettingsInput = z.object({
  memberAutoApprove: z.boolean(),
  checkinCooldownMin: z.number().int().min(0).max(1440),
  blockCheckinOnDues: z.boolean(),
  renewalStartPolicy: z.enum(['CONTINUE', 'TODAY']),
  defaultDueDays: z.number().int().min(0).max(90),
  maxDiscountBpWithoutApproval: z.number().int().min(0).max(10_000),
  brandColor: z.string().regex(/^#[0-9a-fA-F]{6}$/),
  memberCodePrefix: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z]{1,4}$/),
});

// Small module: service logic is a single transaction, kept next to the routes.
const controller = {
  async get(req: Request, res: Response) {
    const ctx = tenantCtx(req);
    ok(res, await withTenant(ctx.tenantId, (db) => settingsRepo.get(db, ctx.tenantId)));
  },
  async update(req: Request, res: Response) {
    const ctx = tenantCtx(req);
    ok(
      res,
      await withTenant(ctx.tenantId, async (db) => {
        const before = await settingsRepo.get(db, ctx.tenantId);
        const after = await settingsRepo.update(db, ctx.tenantId, req.body);
        await audit(db, ctx.actor, {
          tenantId: ctx.tenantId,
          action: 'settings.update',
          entityType: 'settings',
          before,
          after,
        });
        return after;
      }),
    );
  },
};

export const settingsRouter = Router();
settingsRouter.use(requireStaff, requireModule('settings'));
settingsRouter.get('/', requirePermission('dashboard.read'), controller.get);
settingsRouter.put('/', requirePermission('settings.manage'), validate({ body: SettingsInput }), controller.update);
