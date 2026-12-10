import type { FeedbackInput } from '@gymos/shared';
import { withTenant } from '../../db/sql';
import { branchScope, type TenantCtx } from '../../lib/context';
import { feedbackRepo as repo } from './feedback.repo';

export const feedbackService = {
  mine(ctx: TenantCtx, memberId: string) {
    return withTenant(ctx, (db) => repo.mine(db, ctx.tenantId, memberId));
  },
  save(ctx: TenantCtx, memberId: string, input: FeedbackInput) {
    return withTenant(ctx, (db) => repo.save(db, ctx.tenantId, memberId, input));
  },
  summary(ctx: TenantCtx) {
    return withTenant(ctx, async (db) => {
      const branches = branchScope(ctx);
      const summary = await repo.totals(db, ctx.tenantId, branches);
      return {
        ...summary,
        nps: summary.total ? Math.round((100 * (summary.promoters - summary.detractors)) / summary.total) : null,
        responses: await repo.latest(db, ctx.tenantId, branches),
      };
    });
  },
};
