/** Endpoints behind the member mobile app. Members only ever see their own records. */
import type { MemberHome } from '@gymos/shared';
import { inOrder, withTenant } from '../../db/sql';
import type { RequestMeta, TenantCtx } from '../../lib/context';
import { addDays, diffDays, monthStart, rangeBounds, todayInTenant } from '../../lib/dates';
import { AppError, notFound } from '../../lib/errors';
import type { UserClaims } from '../../lib/jwt';
import { attendanceService } from '../attendance/attendance.service';
import { authService } from '../auth/auth.service';
import { billingService } from '../billing/billing.service';
import { branchesService } from '../branches/branches.service';
import { membersService } from '../members/members.service';
import { membershipsService } from '../memberships/memberships.service';
import { tenantLookup, USABLE_STATUSES } from '../platform/tenant-lookup.repo';
import { settingsRepo } from '../settings/settings.repo';
import { staffService } from '../staff/staff.service';
import { memberAppRepo } from './member-app.repo';

function memberIdOf(ctx: TenantCtx): string {
  if (!ctx.memberId) throw new AppError('FORBIDDEN', 'Member profile not found');
  return ctx.memberId;
}

export const memberAppService = {
  notifications(ctx: TenantCtx) {
    const memberId = memberIdOf(ctx);
    return withTenant(ctx, (db) => memberAppRepo.notifications(db, ctx.tenantId, memberId));
  },
  /**
   * Join a gym with its 6-character code. Links an existing desk-created member with the same
   * phone (e.g. imported from Excel) instead of creating a duplicate.
   */
  async enroll(claims: UserClaims, input: { gymCode: string; fullName: string }, meta: RequestMeta) {
    const tenant = await tenantLookup.byGymCode(input.gymCode);
    if (!tenant || !USABLE_STATUSES.includes(tenant.status) || tenant.status === 'SUSPENDED')
      throw new AppError('GYM_CODE_INVALID', 'No gym found with this code');

    return withTenant(tenant.id, async (db) => {
      const control = db.control ?? db;
      const identity = await authService.findIdentity(control, claims.sub);
      if (!identity?.phone) throw new AppError('FORBIDDEN', 'Sign in with your phone number to join a gym');
      await authService.setIdentityNameIfPlaceholder(control, identity.id, input.fullName);

      const user = await staffService.ensureMemberUser(db, tenant.id, identity.id);
      const settings = await settingsRepo.get(db, tenant.id);
      const actor = { type: 'USER' as const, id: user.id, ip: meta.ip, requestId: meta.requestId };

      const existing = await membersService.findByPhone(db, tenant.id, identity.phone);
      let memberId: string;
      if (existing) {
        if (existing.userId && existing.userId !== user.id)
          throw new AppError('ALREADY_ENROLLED', 'This phone is already linked to another account');
        await membersService.linkUser(db, tenant.id, existing.id, user.id);
        memberId = existing.id;
      } else {
        const branch = await branchesService.firstBranch(db, tenant.id);
        const created = await membersService.createIn(
          db,
          { tenantId: tenant.id, userId: user.id, actor },
          {
            fullName: input.fullName,
            phone: identity.phone,
            source: 'APP',
            tags: [],
            homeBranchId: branch.id,
            status: settings.memberAutoApprove ? 'ACTIVE' : 'PENDING_APPROVAL',
            userId: user.id,
          },
        );
        memberId = created.id;
      }

      const membership = { tenantId: tenant.id, userId: user.id, kind: 'MEMBER', status: 'ACTIVE' } as const;
      await authService.publishMembership(db, identity.id, membership);
      const tokens = await authService.issueSessionFor(db, identity.id, membership, meta);
      return {
        ...tokens,
        tenant: { id: tenant.id, name: tenant.name, slug: tenant.slug },
        memberId,
        pendingApproval: !settings.memberAutoApprove && !existing,
      };
    });
  },

  home(ctx: TenantCtx): Promise<MemberHome> {
    const memberId = memberIdOf(ctx);
    return withTenant(ctx, async (db) => {
      const member = await membersService.getIn(db, ctx, memberId);
      const today = todayInTenant(ctx.timezone);
      const month = rangeBounds(monthStart(today), today, ctx.timezone);
      const [due, checkInsThisMonth, days] = await inOrder(
        () => billingService.memberDue(db, ctx.tenantId, memberId),
        () =>
          attendanceService.recent(db, ctx.tenantId, {
            memberId,
            from: month.from,
            to: month.to,
            branchScope: null,
            cursor: null,
            limit: 500,
          }),
        () => attendanceService.memberDays(db, ctx.tenantId, memberId, ctx.timezone, 120),
      );
      const allowed = checkInsThisMonth.filter((a) => a.outcome === 'ALLOWED' || a.outcome === 'ALLOWED_WITH_WARNING');
      const cm = member.currentMembership;
      return {
        member: { id: member.id, fullName: member.fullName, memberCode: member.memberCode },
        gym: { name: ctx.tenantName, slug: ctx.tenantSlug },
        membership: cm
          ? {
              planName: cm.planName,
              endDate: cm.endDate,
              status: cm.status,
              daysLeft: Math.max(0, diffDays(today, cm.endDate)),
            }
          : null,
        duePaise: due,
        checkInsThisMonth: allowed.length,
        streakDays: streak(
          days.map((d) => d.day),
          today,
        ),
        lastCheckInAt: member.lastCheckInAt,
      };
    });
  },

  memberships(ctx: TenantCtx) {
    return membershipsService.listForMember(ctx, memberIdOf(ctx));
  },

  async invoices(ctx: TenantCtx) {
    const page = await billingService.list({ ...ctx, allBranches: true }, { memberId: memberIdOf(ctx), limit: 100 });
    return page.data;
  },

  invoice(ctx: TenantCtx, id: string) {
    const memberId = memberIdOf(ctx);
    return withTenant(ctx, async (db) => {
      const inv = await billingService.detailIn(db, ctx, id);
      if (inv.memberId !== memberId) throw notFound('Invoice');
      return inv;
    });
  },

  async attendance(ctx: TenantCtx) {
    const page = await attendanceService.list({ ...ctx, allBranches: true }, { memberId: memberIdOf(ctx), limit: 50 });
    return page.data;
  },
};

/** Consecutive days with a check-in, counting back from today (or yesterday if not yet in today). */
export function streak(daysDesc: string[], today: string): number {
  const set = new Set(daysDesc);
  let cursor = set.has(today) ? today : addDays(today, -1);
  let n = 0;
  while (set.has(cursor)) {
    n++;
    cursor = addDays(cursor, -1);
  }
  return n;
}
