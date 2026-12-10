import { Router } from 'express';
import { CampaignInput, CampaignPreference, CouponInput, IdParam, ProductStatus } from '@gymos/shared';
import { tenantCtx } from '../../lib/context';
import { created, ok, p, validate } from '../../lib/http';
import { requireMember, requireModule, requirePermission, requireStaff } from '../../middleware/auth';
import { promotionsService as service } from './promotions.service';

export const staffCampaignRouter = Router();
staffCampaignRouter.use(requireStaff, requireModule('campaigns'), requirePermission('campaigns.manage'));
staffCampaignRouter.get('/', async (req, res) => ok(res, await service.campaigns(tenantCtx(req))));
staffCampaignRouter.post('/', validate({ body: CampaignInput }), async (req, res) => {
  created(res, await service.createCampaign(tenantCtx(req), req.body));
});
staffCampaignRouter.post('/:id/send', validate({ params: IdParam }), async (req, res) => {
  ok(res, await service.sendCampaign(tenantCtx(req), p<{ id: string }>(req).id));
});

export const memberCampaignRouter = Router();
memberCampaignRouter.use(requireMember, requireModule('campaigns'));
memberCampaignRouter.get('/', async (req, res) => ok(res, await service.inbox(tenantCtx(req), req.user!.memberId!)));
memberCampaignRouter.put('/preference', validate({ body: CampaignPreference }), async (req, res) => {
  ok(res, await service.preferences(tenantCtx(req), req.user!.memberId!, req.body.optedIn));
});

export const couponsRouter = Router();
couponsRouter.use(requireStaff, requireModule('coupons'), requirePermission('coupons.manage'));
couponsRouter.get('/', async (req, res) => ok(res, await service.coupons(tenantCtx(req))));
couponsRouter.post('/', validate({ body: CouponInput }), async (req, res) => {
  created(res, await service.createCoupon(tenantCtx(req), req.body));
});
couponsRouter.put('/:id/status', validate({ params: IdParam, body: ProductStatus }), async (req, res) => {
  ok(res, await service.couponStatus(tenantCtx(req), p<{ id: string }>(req).id, req.body.active));
});
