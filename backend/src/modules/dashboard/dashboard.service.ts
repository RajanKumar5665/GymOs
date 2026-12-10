/** Dashboard + basic reports. Read-only aggregation over other modules' services. */
import type { DashboardStats } from '@gymos/shared';
import { inOrder, withTenant } from '../../db/sql';
import { branchScope, type TenantCtx } from '../../lib/context';
import { addDays, dayBounds, monthStart, rangeBounds, todayInTenant } from '../../lib/dates';
import { AppError } from '../../lib/errors';
import { attendanceService } from '../attendance/attendance.service';
import { billingService } from '../billing/billing.service';
import { leadsService } from '../leads/leads.service';
import { membershipsService } from '../memberships/memberships.service';

export const dashboardService = {
  stats(ctx: TenantCtx): Promise<DashboardStats> {
    return withTenant(ctx, async (db) => {
      const scope = branchScope(ctx);
      const today = todayInTenant(ctx.timezone);
      const day = dayBounds(today, ctx.timezone);
      const month = rangeBounds(monthStart(today), today, ctx.timezone);
      const canSeeMoney = ctx.permissions.includes('billing.read');

      const [activeMembers, checkInsToday, revenueToday, revenueMonth, dues, expiring, leadStats, recent] =
        await inOrder(
          () => membershipsService.countActive(db, ctx.tenantId, today, scope),
          () => attendanceService.countBetween(db, ctx.tenantId, day.from, day.to, scope),
          () => (canSeeMoney ? billingService.revenue(db, ctx.tenantId, day.from, day.to, scope) : 0),
          () => (canSeeMoney ? billingService.revenue(db, ctx.tenantId, month.from, month.to, scope) : 0),
          () => (canSeeMoney ? billingService.totalDues(db, ctx.tenantId, scope) : 0),
          () => membershipsService.expiring(db, ctx.tenantId, today, 7, scope, 100),
          () =>
            ctx.permissions.includes('leads.read')
              ? leadsService.stats(db, ctx.tenantId, scope)
              : { newLeads: 0, followUpsDue: 0 },
          () => attendanceService.recent(db, ctx.tenantId, { branchScope: scope, cursor: null, limit: 10 }),
        );

      return {
        activeMembers,
        checkInsToday,
        revenueTodayPaise: revenueToday,
        revenueMonthPaise: revenueMonth,
        duesPaise: dues,
        expiringIn7Days: expiring.length,
        newLeads: leadStats.newLeads,
        followUpsDue: leadStats.followUpsDue,
        expiring: expiring
          .slice(0, 10)
          .map((e) => ({ memberId: e.memberId, fullName: e.fullName, phone: e.phone, endDate: e.endDate })),
        recentCheckIns: recent.slice(0, 10),
      };
    });
  },

  /** Revenue, attendance, GST and lead-funnel report for a date range (max 366 days). */
  report(ctx: TenantCtx, fromDate: string, toDate: string) {
    if (toDate < fromDate) throw new AppError('VALIDATION_FAILED', '"to" must be after "from"');
    if (addDays(fromDate, 366) < toDate) throw new AppError('VALIDATION_FAILED', 'Reports are limited to one year');
    return withTenant(ctx, async (db) => {
      const r = rangeBounds(fromDate, toDate, ctx.timezone);
      const [revenueByDay, revenueByMethod, attendanceByDay, attendanceByHour, gst, leadFunnel, expiringNext30] =
        await inOrder(
          () => billingService.revenueByDay(db, ctx.tenantId, r.from, r.to, ctx.timezone),
          () => billingService.revenueByMethod(db, ctx.tenantId, r.from, r.to),
          () => attendanceService.byDay(db, ctx.tenantId, r.from, r.to, ctx.timezone),
          () => attendanceService.byHour(db, ctx.tenantId, r.from, r.to, ctx.timezone),
          () => billingService.gstSummary(db, ctx.tenantId, fromDate, toDate),
          () => leadsService.funnel(db, ctx.tenantId, r.from, r.to),
          () => membershipsService.expiring(db, ctx.tenantId, todayInTenant(ctx.timezone), 30, branchScope(ctx), 500),
        );
      return {
        from: fromDate,
        to: toDate,
        revenue: {
          totalPaise: revenueByDay.reduce((s, d) => s + d.amountPaise, 0),
          byDay: revenueByDay,
          byMethod: revenueByMethod,
        },
        attendance: {
          total: attendanceByDay.reduce((s, d) => s + d.count, 0),
          byDay: attendanceByDay,
          byHour: attendanceByHour,
        },
        gst,
        leads: leadFunnel,
        expiringNext30,
      };
    });
  },
};
