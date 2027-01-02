import { isUniqueViolation, withTenant, type Db } from '../../db/sql';
import type { TenantCtx } from '../../lib/context';
import { AppError, notFound } from '../../lib/errors';
import { audit } from '../platform/audit.repo';
import { plansRepo, type PlanInput } from './plans.repo';

/** Seeded for every new gym (editable). Prices include 18% GST. */
export const DEFAULT_PLANS: PlanInput[] = [
  {
    name: 'Monthly',
    durationDays: 30,
    pricePaise: 150_000,
    gstRateBp: 1800,
    priceIncludesGst: true,
    maxFreezeDays: 0,
    maxFreezes: 0,
    isActive: true,
  },
  {
    name: 'Quarterly',
    durationDays: 90,
    pricePaise: 400_000,
    gstRateBp: 1800,
    priceIncludesGst: true,
    maxFreezeDays: 15,
    maxFreezes: 1,
    isActive: true,
  },
  {
    name: 'Half-yearly',
    durationDays: 180,
    pricePaise: 700_000,
    gstRateBp: 1800,
    priceIncludesGst: true,
    maxFreezeDays: 30,
    maxFreezes: 2,
    isActive: true,
  },
  {
    name: 'Yearly',
    durationDays: 365,
    pricePaise: 1_200_000,
    gstRateBp: 1800,
    priceIncludesGst: true,
    maxFreezeDays: 45,
    maxFreezes: 3,
    isActive: true,
  },
];

function mapConflict(err: unknown): never {
  if (isUniqueViolation(err)) throw new AppError('CONFLICT', 'A plan with this name already exists');
  throw err;
}

export const plansService = {
  list(ctx: TenantCtx, activeOnly = false) {
    return withTenant(ctx, (db) => plansRepo.list(db, ctx.tenantId, activeOnly));
  },

  create(ctx: TenantCtx, input: PlanInput) {
    return withTenant(ctx, async (db) => {
      const plan = await plansRepo.insert(db, ctx.tenantId, input).catch(mapConflict);
      await audit(db, ctx.actor, {
        tenantId: ctx.tenantId,
        action: 'plan.create',
        entityType: 'membership_plan',
        entityId: plan.id,
        after: plan,
      });
      return plan;
    });
  },

  update(ctx: TenantCtx, id: string, input: PlanInput) {
    return withTenant(ctx, async (db) => {
      const before = await plansRepo.get(db, ctx.tenantId, id);
      if (!before) throw notFound('Plan');
      // Existing memberships keep their purchase-time snapshot; edits only affect future sales.
      const after = await plansRepo.update(db, ctx.tenantId, id, input).catch(mapConflict);
      await audit(db, ctx.actor, {
        tenantId: ctx.tenantId,
        action: 'plan.update',
        entityType: 'membership_plan',
        entityId: id,
        before,
        after,
      });
      return after;
    });
  },

  activeIn(db: Db, tenantId: string) {
    return plansRepo.list(db, tenantId, true);
  },

  async requireActive(db: Db, tenantId: string, id: string) {
    const plan = await plansRepo.get(db, tenantId, id);
    if (!plan) throw notFound('Plan');
    if (!plan.isActive) throw new AppError('PLAN_INACTIVE', 'This plan is no longer sold');
    return plan;
  },

  async seedDefaults(db: Db, tenantId: string) {
    for (const p of DEFAULT_PLANS) await plansRepo.insertIfMissing(db, tenantId, p);
  },
};
