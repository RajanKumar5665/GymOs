import { withTenant } from '../../db/sql';
import { branchScope, type TenantCtx } from '../../lib/context';
import { todayInTenant } from '../../lib/dates';
import { AppError, notFound } from '../../lib/errors';
import { membershipsService } from '../memberships/memberships.service';
import { audit } from '../platform/audit.repo';
import { referralsRepo as repo } from './referrals.repo';

export const referralsService = {
  list(ctx: TenantCtx) {
    return withTenant(ctx, async (db) => ({
      bonusDays: await repo.bonusDays(db, ctx.tenantId),
      referrals: await repo.list(db, ctx.tenantId, todayInTenant(ctx.timezone), branchScope(ctx)),
    }));
  },

  setBonusDays(ctx: TenantCtx, bonusDays: number) {
    return withTenant(ctx, async (db) => {
      const before = await repo.bonusDays(db, ctx.tenantId);
      await repo.setBonusDays(db, ctx.tenantId, bonusDays);
      await audit(db, ctx.actor, {
        tenantId: ctx.tenantId,
        action: 'referral.settings',
        entityType: 'settings',
        before: { bonusDays: before },
        after: { bonusDays },
      });
      return { bonusDays };
    });
  },

  /** Extend the referrer's latest membership once the person they brought in has paid. */
  award(ctx: TenantCtx, referredMemberId: string) {
    return withTenant(ctx, async (db) => {
      const today = todayInTenant(ctx.timezone);
      // Serialises double clicks: the second request sees the reward and stops.
      await repo.lockMember(db, ctx.tenantId, referredMemberId);
      const referral = await repo.get(db, ctx.tenantId, today, branchScope(ctx), referredMemberId);
      if (!referral) throw notFound('Referral');
      if (referral.state === 'AWARDED') throw new AppError('CONFLICT', 'This referral has already been rewarded');
      if (referral.state === 'WAITING_PAYMENT')
        throw new AppError('CONFLICT', `${referral.memberName} has not paid for a membership yet`);
      const days = await repo.bonusDays(db, ctx.tenantId);
      if (!days) throw new AppError('CONFLICT', 'Set the referral bonus days first');
      const extended = await membershipsService.extendLatest(db, ctx, referral.referrerId, days);
      if (!extended) throw new AppError('CONFLICT', `${referral.referrerName} has no running membership to extend`);
      await repo.insertReward(db, ctx.tenantId, referral, extended.id, days);
      await audit(db, ctx.actor, {
        tenantId: ctx.tenantId,
        action: 'referral.reward',
        entityType: 'membership',
        entityId: extended.id,
        before: { endDate: extended.previousEnd },
        after: { endDate: extended.endDate, bonusDays: days, referredMemberId },
      });
      return { membershipId: extended.id, endDate: extended.endDate, bonusDays: days };
    });
  },
};
