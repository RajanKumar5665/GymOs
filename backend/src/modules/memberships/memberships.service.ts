/**
 * Assign / renew / freeze / unfreeze / cancel memberships.
 * Every write recomputes statuses for the member so status is never stale after a change.
 */
import type { AssignMembershipInput, InvoiceDetail, Membership, MembershipPlan } from '@gymos/shared';
import { withTenant, type Db } from '../../db/sql';
import { queueRepo } from '../../jobs/queue.repo';
import type { TenantCtx } from '../../lib/context';
import { addDays, diffDays, todayInTenant } from '../../lib/dates';
import { AppError, notFound } from '../../lib/errors';
import { computeLine } from '../../lib/gst';
import { billingService } from '../billing/billing.service';
import { branchesService } from '../branches/branches.service';
import { membersService } from '../members/members.service';
import { audit } from '../platform/audit.repo';
import { plansService } from '../plans/plans.service';
import { promotionsService } from '../promotions/promotions.service';
import { settingsRepo } from '../settings/settings.repo';
import { membershipsRepo, type LockedMembership, type PlanSnapshot } from './memberships.repo';

export interface AssignResult {
  membership: Membership;
  invoice: InvoiceDetail;
}

function snapshot(plan: MembershipPlan): PlanSnapshot {
  return {
    name: plan.name,
    durationDays: plan.durationDays,
    pricePaise: plan.pricePaise,
    gstRateBp: plan.gstRateBp,
    maxFreezeDays: plan.maxFreezeDays,
    maxFreezes: plan.maxFreezes,
  };
}

async function lockOrThrow(db: Db, ctx: TenantCtx, id: string): Promise<LockedMembership> {
  const m = await membershipsRepo.lock(db, ctx.tenantId, id);
  if (!m) throw notFound('Membership');
  await membersService.getIn(db, ctx, m.memberId); // branch scope check
  return m;
}

export const membershipsService = {
  quoteCoupon(ctx: TenantCtx, memberId: string, planId: string, code: string) {
    return withTenant(ctx, async (db) => {
      await membersService.getIn(db, ctx, memberId);
      const plan = await plansService.requireActive(db, ctx.tenantId, planId);
      const { discountPaise } = await promotionsService.reserveCoupon(
        db,
        ctx,
        code,
        memberId,
        plan.pricePaise,
        todayInTenant(ctx.timezone),
      );
      const computed = computeLine({
        unitPricePaise: plan.pricePaise,
        quantity: 1,
        discountPaise,
        gstRateBp: plan.gstRateBp,
        priceIncludesGst: plan.priceIncludesGst,
      });
      return { discountPaise, totalPaise: computed.lineTotalPaise };
    });
  },
  listForMember(ctx: TenantCtx, memberId: string) {
    return withTenant(ctx, async (db) => {
      await membersService.getIn(db, ctx, memberId);
      return membershipsRepo.listForMember(db, ctx.tenantId, memberId);
    });
  },

  /** Inside an existing transaction (also used by lead conversion). */
  async assignIn(
    db: Db,
    ctx: TenantCtx,
    memberId: string,
    input: AssignMembershipInput,
    idempotencyKey: string | null,
  ): Promise<AssignResult> {
    const member = await membersService.getIn(db, ctx, memberId);
    if (member.status !== 'ACTIVE')
      throw new AppError(
        'MEMBERSHIP_NOT_ACTIVE',
        member.status === 'PENDING_APPROVAL' ? 'Approve this member first' : 'This member is archived',
      );
    const plan = await plansService.requireActive(db, ctx.tenantId, input.planId);
    const settings = await settingsRepo.get(db, ctx.tenantId);
    const branch = await branchesService.resolveBranch(
      db,
      ctx,
      input.branchId ??
        (ctx.allBranches || ctx.branchIds.includes(member.homeBranchId) ? member.homeBranchId : undefined),
    );
    const today = todayInTenant(ctx.timezone);

    // Start date: explicit, or continue after the current membership, or today.
    const latestEnd = await membershipsRepo.latestEnd(db, ctx.tenantId, memberId);
    const startDate =
      input.startDate ??
      (settings.renewalStartPolicy === 'CONTINUE' && latestEnd && latestEnd >= today ? addDays(latestEnd, 1) : today);
    const endDate = addDays(startDate, plan.durationDays - 1);
    if (await membershipsRepo.overlaps(db, ctx.tenantId, memberId, startDate, endDate)) {
      throw new AppError(
        'CONFLICT',
        `This overlaps an existing membership (current one ends ${latestEnd}). Choose a later start date.`,
      );
    }

    if (input.couponCode && input.discountPaise > 0)
      throw new AppError('VALIDATION_FAILED', 'Use one discount per membership');
    const coupon = input.couponCode
      ? await promotionsService.reserveCoupon(db, ctx, input.couponCode, memberId, plan.pricePaise, today)
      : null;
    const discountPaise = coupon?.discountPaise ?? input.discountPaise;
    // Manual discounts need manager approval above the gym limit. A vendor-approved coupon has its own limit.
    if (discountPaise > plan.pricePaise)
      throw new AppError('DISCOUNT_EXCEEDS_PRICE', 'Discount cannot be more than the price');
    const maxFree = Math.floor((plan.pricePaise * settings.maxDiscountBpWithoutApproval) / 10_000);
    if (!coupon && discountPaise > maxFree && !ctx.permissions.includes('discounts.above_limit')) {
      throw new AppError(
        'PERMISSION_DENIED',
        `Discounts above ${settings.maxDiscountBpWithoutApproval / 100}% need a manager`,
      );
    }

    const invoice = await billingService.createInvoice(db, ctx, {
      branch,
      member: { id: member.id, fullName: member.fullName },
      invoiceDate: today,
      dueDate: input.dueDate ?? addDays(today, settings.defaultDueDays),
      lines: [
        {
          description: `${plan.name} membership (${startDate} to ${endDate})`,
          hsnSac: '999723',
          unitPricePaise: plan.pricePaise,
          quantity: 1,
          discountPaise,
          gstRateBp: plan.gstRateBp,
          priceIncludesGst: plan.priceIncludesGst,
          refType: 'MEMBERSHIP',
          refId: null,
        },
      ],
    });

    const prev = await membershipsRepo.latestId(db, ctx.tenantId, memberId);
    const { id } = await membershipsRepo.insert(db, ctx.tenantId, {
      memberId,
      planId: plan.id,
      planSnapshot: snapshot(plan),
      startDate,
      endDate,
      status: startDate > today ? 'UPCOMING' : 'ACTIVE',
      invoiceId: invoice.id,
      renewedFromId: prev?.id ?? null,
      createdBy: ctx.userId,
    });
    // (the invoice line was inserted before the membership existed)
    await billingService.linkLineRef(db, ctx.tenantId, invoice.id, 'MEMBERSHIP', id);
    if (coupon) await promotionsService.redeemCoupon(db, ctx, coupon.couponId, memberId, id, discountPaise);

    if (input.payment) await billingService.recordPayment(db, ctx, invoice.id, input.payment, idempotencyKey);

    await audit(db, ctx.actor, {
      tenantId: ctx.tenantId,
      action: prev ? 'membership.renew' : 'membership.assign',
      entityType: 'membership',
      entityId: id,
      after: { planId: plan.id, startDate, endDate, discountPaise, couponId: coupon?.couponId, invoiceId: invoice.id },
    });
    await queueRepo.enqueue(
      db,
      'notify.membership-assigned',
      { tenantId: ctx.tenantId, membershipId: id },
      { tenantId: ctx.tenantId, dedupeKey: `assigned:${id}` },
    );

    return {
      membership: (await membershipsRepo.get(db, ctx.tenantId, id))!,
      invoice: await billingService.detailIn(db, ctx, invoice.id),
    };
  },

  assign(ctx: TenantCtx, memberId: string, input: AssignMembershipInput, idempotencyKey: string | null) {
    return withTenant(ctx, (db) => this.assignIn(db, ctx, memberId, input, idempotencyKey));
  },

  /** A membership sold in the gym's previous system: no new invoice and no message to the member. */
  async importIn(db: Db, ctx: TenantCtx, memberId: string, plan: MembershipPlan, endDate: string) {
    const today = todayInTenant(ctx.timezone);
    const planned = addDays(endDate, 1 - plan.durationDays);
    // A date beyond one plan length means time was added earlier; the membership is still running today.
    const startDate = planned > today ? today : planned;
    const { id } = await membershipsRepo.insert(db, ctx.tenantId, {
      memberId,
      planId: plan.id,
      planSnapshot: snapshot(plan),
      startDate,
      endDate,
      status: endDate < today ? 'EXPIRED' : 'ACTIVE',
      invoiceId: null,
      renewedFromId: null,
      createdBy: ctx.userId,
    });
    await audit(db, ctx.actor, {
      tenantId: ctx.tenantId,
      action: 'membership.import',
      entityType: 'membership',
      entityId: id,
      after: { planId: plan.id, startDate, endDate },
    });
  },

  /** Add days to the last running membership, so no later renewal can overlap. Null when none is running. */
  async extendLatest(db: Db, ctx: TenantCtx, memberId: string, days: number) {
    const m = await membershipsRepo.lockLatestRunning(db, ctx.tenantId, memberId, todayInTenant(ctx.timezone));
    if (!m) return null;
    const endDate = addDays(m.endDate, days);
    await membershipsRepo.setEndDate(db, ctx.tenantId, m.id, endDate);
    return { id: m.id, previousEnd: m.endDate, endDate };
  },

  freeze(ctx: TenantCtx, id: string, input: { startDate: string; days: number; reason?: string }) {
    return withTenant(ctx, async (db) => {
      const m = await lockOrThrow(db, ctx, id);
      const today = todayInTenant(ctx.timezone);
      if (!['ACTIVE', 'UPCOMING', 'FROZEN'].includes(m.status))
        throw new AppError('MEMBERSHIP_NOT_ACTIVE', 'Only running memberships can be frozen');
      if (input.startDate < today) throw new AppError('VALIDATION_FAILED', 'A freeze cannot start in the past');
      if (input.startDate < m.startDate || input.startDate > m.endDate)
        throw new AppError('VALIDATION_FAILED', 'Freeze must start within the membership period');

      const { maxFreezeDays, maxFreezes } = m.planSnapshot;
      if (maxFreezes === 0 || maxFreezeDays === 0)
        throw new AppError('FREEZE_NOT_ALLOWED', 'This plan does not allow freezing');
      const stats = await membershipsRepo.freezeStats(db, ctx.tenantId, id);
      if (stats.count >= maxFreezes)
        throw new AppError('FREEZE_LIMIT_REACHED', `This plan allows ${maxFreezes} freeze(s)`);
      if (stats.days + input.days > maxFreezeDays) {
        throw new AppError(
          'FREEZE_LIMIT_REACHED',
          `Only ${maxFreezeDays - stats.days} freeze day(s) left on this plan`,
        );
      }
      const freezeEnd = addDays(input.startDate, input.days - 1);
      if (await membershipsRepo.freezeOverlaps(db, ctx.tenantId, id, input.startDate, freezeEnd))
        throw new AppError('CONFLICT', 'This overlaps another freeze');

      // Later memberships (renewals) must not collide with the extended end date.
      const newEnd = addDays(m.endDate, input.days);
      await membershipsRepo.insertFreeze(db, ctx.tenantId, {
        membershipId: id,
        startDate: input.startDate,
        endDate: freezeEnd,
        reason: input.reason ?? null,
        createdBy: ctx.userId,
      });
      await membershipsRepo.setEndDate(db, ctx.tenantId, id, newEnd);
      await shiftLaterMemberships(db, ctx, m, input.days);
      await membershipsRepo.refreshStatuses(db, ctx.tenantId, today, m.memberId);
      await audit(db, ctx.actor, {
        tenantId: ctx.tenantId,
        action: 'membership.freeze',
        entityType: 'membership',
        entityId: id,
        before: { endDate: m.endDate },
        after: { ...input, endDate: newEnd },
      });
      return (await membershipsRepo.get(db, ctx.tenantId, id))!;
    });
  },

  unfreeze(ctx: TenantCtx, id: string) {
    return withTenant(ctx, async (db) => {
      const m = await lockOrThrow(db, ctx, id);
      const today = todayInTenant(ctx.timezone);
      const f = await membershipsRepo.openFreeze(db, ctx.tenantId, id, today);
      if (!f) throw new AppError('CONFLICT', 'There is no current or upcoming freeze');
      let unused: number;
      if (f.startDate >= today) {
        unused = diffDays(f.startDate, f.endDate) + 1;
        await membershipsRepo.deleteFreeze(db, ctx.tenantId, f.id);
      } else {
        unused = diffDays(today, f.endDate) + 1;
        await membershipsRepo.setFreezeEnd(db, ctx.tenantId, f.id, addDays(today, -1));
      }
      const newEnd = addDays(m.endDate, -unused);
      await membershipsRepo.setEndDate(db, ctx.tenantId, id, newEnd);
      await shiftLaterMemberships(db, ctx, m, -unused);
      await membershipsRepo.refreshStatuses(db, ctx.tenantId, today, m.memberId);
      await audit(db, ctx.actor, {
        tenantId: ctx.tenantId,
        action: 'membership.unfreeze',
        entityType: 'membership',
        entityId: id,
        before: { endDate: m.endDate },
        after: { endDate: newEnd },
      });
      return (await membershipsRepo.get(db, ctx.tenantId, id))!;
    });
  },

  cancel(ctx: TenantCtx, id: string, reason: string) {
    return withTenant(ctx, async (db) => {
      const m = await lockOrThrow(db, ctx, id);
      if (m.status === 'CANCELLED') return (await membershipsRepo.get(db, ctx.tenantId, id))!;
      await membershipsRepo.cancel(db, ctx.tenantId, id, reason);
      // Unpaid invoice → void it so it no longer shows as a due. Paid → staff decides on a refund.
      if (m.invoiceId) {
        const inv = await billingService.detailIn(db, ctx, m.invoiceId);
        if (inv.paidPaise === 0 && inv.status !== 'VOID')
          await billingService.voidIn(db, ctx, m.invoiceId, `Membership cancelled: ${reason}`);
      }
      await audit(db, ctx.actor, {
        tenantId: ctx.tenantId,
        action: 'membership.cancel',
        entityType: 'membership',
        entityId: id,
        after: { reason },
      });
      return (await membershipsRepo.get(db, ctx.tenantId, id))!;
    });
  },

  /** Void an invoice and cancel memberships sold on it. */
  voidInvoice(ctx: TenantCtx, invoiceId: string, reason: string) {
    return withTenant(ctx, async (db) => {
      await billingService.assertInvoiceInScope(db, ctx, invoiceId);
      await billingService.voidIn(db, ctx, invoiceId, reason);
      for (const m of await membershipsRepo.byInvoice(db, ctx.tenantId, invoiceId)) {
        await membershipsRepo.cancel(db, ctx.tenantId, m.id, `Invoice voided: ${reason}`);
      }
      return billingService.detailIn(db, ctx, invoiceId);
    });
  },

  // Read helpers for other modules (they must not import this module's repo).
  getById: membershipsRepo.get,
  coveringToday: membershipsRepo.coveringToday,
  history: membershipsRepo.history,
  expiring: membershipsRepo.expiring,
  countActive: membershipsRepo.countActive,

  /** Nightly job. */
  refreshStatuses(tenantId: string, today: string) {
    return withTenant(tenantId, (db) => membershipsRepo.refreshStatuses(db, tenantId, today));
  },
};

/** When a freeze changes a membership's length, push (or pull) later renewals by the same days. */
async function shiftLaterMemberships(db: Db, ctx: TenantCtx, m: LockedMembership, days: number) {
  const later = (await membershipsRepo.listForMember(db, ctx.tenantId, m.memberId)).filter(
    (x) => x.id !== m.id && x.status !== 'CANCELLED' && x.startDate > m.endDate,
  );
  if (!later.length || days === 0) return;
  await membershipsRepo.shiftDates(
    db,
    ctx.tenantId,
    later.map((x) => x.id),
    days,
  );
}
