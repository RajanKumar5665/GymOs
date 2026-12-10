import type { ExpensePeriod } from '@gymos/shared';
import { withTenant } from '../../db/sql';
import { branchScope, type TenantCtx } from '../../lib/context';
import { addDays, todayInTenant } from '../../lib/dates';
import { insightsRepo as repo } from './insights.repo';

export const insightsService = {
  retention(ctx: TenantCtx, days: number) {
    const today = todayInTenant(ctx.timezone);
    return withTenant(ctx, (db) =>
      repo.retention(db, ctx.tenantId, branchScope(ctx), today, addDays(today, -days), addDays(today, 7), ctx.timezone),
    );
  },
  gst(ctx: TenantCtx, period: ExpensePeriod) {
    return withTenant(ctx, async (db) => ({
      totals: await repo.gstTotals(db, ctx.tenantId, branchScope(ctx), period),
      invoices: await repo.gstInvoices(db, ctx.tenantId, branchScope(ctx), period),
    }));
  },
};
