import { Router } from 'express';
import { IdParam, ReferralSettingsInput } from '@gymos/shared';
import { tenantCtx } from '../../lib/context';
import { ok, p, validate } from '../../lib/http';
import { requireModule, requirePermission, requireStaff } from '../../middleware/auth';
import { referralsService as service } from './referrals.service';

export const referralsRouter = Router();
referralsRouter.use(requireStaff, requireModule('coupons'), requirePermission('coupons.manage'));
referralsRouter.get('/', async (req, res) => ok(res, await service.list(tenantCtx(req))));
referralsRouter.put('/settings', validate({ body: ReferralSettingsInput }), async (req, res) => {
  ok(res, await service.setBonusDays(tenantCtx(req), req.body.bonusDays));
});
referralsRouter.post('/:id/reward', validate({ params: IdParam }), async (req, res) => {
  ok(res, await service.award(tenantCtx(req), p<{ id: string }>(req).id));
});
