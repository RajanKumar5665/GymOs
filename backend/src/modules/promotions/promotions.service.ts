import type { CampaignInput, CouponInput } from '@gymos/shared';
import { isUniqueViolation, withTenant, type Db } from '../../db/sql';
import { branchScope, type TenantCtx } from '../../lib/context';
import { addDays, todayInTenant } from '../../lib/dates';
import { AppError, notFound } from '../../lib/errors';
import { audit } from '../platform/audit.repo';
import { entitlements } from '../platform/entitlements.repo';
import { promotionsRepo as repo } from './promotions.repo';

export const promotionsService = {
  campaigns(ctx: TenantCtx) {
    return withTenant(ctx, (db) => repo.campaigns(db, ctx.tenantId, ctx.allBranches ? null : ctx.userId));
  },
  createCampaign(ctx: TenantCtx, input: CampaignInput) {
    return withTenant(ctx, async (db) => {
      const campaign = await repo.createCampaign(db, ctx.tenantId, ctx.userId, input);
      await audit(db, ctx.actor, {
        tenantId: ctx.tenantId,
        action: 'campaign.create',
        entityType: 'campaign',
        entityId: campaign.id,
      });
      return campaign;
    });
  },
  sendCampaign(ctx: TenantCtx, id: string) {
    return withTenant(ctx, async (db) => {
      const campaign = await repo.lockCampaign(db, ctx.tenantId, id, ctx.allBranches ? null : ctx.userId);
      if (!campaign) throw notFound('Campaign');
      if (campaign.sentAt) return campaign;
      const today = todayInTenant(ctx.timezone);
      const count = await repo.recipients(
        db,
        ctx.tenantId,
        id,
        campaign.segment,
        branchScope(ctx),
        today,
        addDays(today, 7),
      );
      if (!count) throw new AppError('CONFLICT', 'No opted-in members match this audience');
      const sent = await repo.publish(db, ctx.tenantId, id, count);
      await audit(db, ctx.actor, {
        tenantId: ctx.tenantId,
        action: 'campaign.send',
        entityType: 'campaign',
        entityId: id,
        after: { count },
      });
      return sent;
    });
  },
  inbox(ctx: TenantCtx, member: string) {
    return withTenant(ctx, async (db) => ({
      ...(await repo.preference(db, ctx.tenantId, member)),
      messages: await repo.inbox(db, ctx.tenantId, member),
    }));
  },
  preferences(ctx: TenantCtx, member: string, optedIn: boolean) {
    return withTenant(ctx, (db) => repo.preferenceUpdate(db, ctx.tenantId, member, optedIn));
  },
  coupons(ctx: TenantCtx) {
    return withTenant(ctx, (db) => repo.coupons(db, ctx.tenantId));
  },
  createCoupon(ctx: TenantCtx, input: CouponInput) {
    return withTenant(ctx, async (db) => {
      if (input.endsOn < todayInTenant(ctx.timezone))
        throw new AppError('VALIDATION_FAILED', 'Coupon expiry cannot be in the past');
      try {
        const coupon = await repo.createCoupon(db, ctx.tenantId, input);
        await audit(db, ctx.actor, {
          tenantId: ctx.tenantId,
          action: 'coupon.create',
          entityType: 'coupon',
          entityId: coupon.id,
          after: input,
        });
        return coupon;
      } catch (error) {
        if (isUniqueViolation(error, 'membership_coupons_tenant_id_code_key'))
          throw new AppError('CONFLICT', 'This coupon code already exists');
        throw error;
      }
    });
  },
  couponStatus(ctx: TenantCtx, id: string, active: boolean) {
    return withTenant(ctx, async (db) => {
      if (!(await repo.couponStatus(db, ctx.tenantId, id, active))) throw notFound('Coupon');
      await audit(db, ctx.actor, {
        tenantId: ctx.tenantId,
        action: 'coupon.status',
        entityType: 'coupon',
        entityId: id,
        after: { active },
      });
      return { active };
    });
  },
  async reserveCoupon(db: Db, ctx: TenantCtx, code: string, member: string, price: number, today: string) {
    if (!(await entitlements.isEnabled(ctx.tenantId, 'coupons')))
      throw new AppError('MODULE_DISABLED', 'Coupons are not enabled');
    const coupon = await repo.lockCoupon(db, ctx.tenantId, code);
    if (!coupon?.active || coupon.endsOn < today)
      throw new AppError('VALIDATION_FAILED', 'This coupon is unavailable or expired');
    const { count, used } = await repo.usage(db, ctx.tenantId, coupon.id, member);
    if (used || count >= coupon.maxRedemptions) throw new AppError('CONFLICT', 'Coupon redemption limit reached');
    const discountPaise = Math.floor((price * coupon.rateBp) / 10_000);
    if (!discountPaise) throw new AppError('VALIDATION_FAILED', 'This coupon cannot be applied to this plan');
    return { couponId: coupon.id, discountPaise };
  },
  redeemCoupon(db: Db, ctx: TenantCtx, coupon: string, member: string, membership: string, discount: number) {
    return repo.redeem(db, ctx.tenantId, coupon, member, membership, discount);
  },
};
