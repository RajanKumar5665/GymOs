import type { ClassAttendance, ClassInput } from '@gymos/shared';
import { withTenant } from '../../db/sql';
import { branchScope, type TenantCtx } from '../../lib/context';
import { AppError, notFound } from '../../lib/errors';
import { branchesService } from '../branches/branches.service';
import { membersService } from '../members/members.service';
import { audit } from '../platform/audit.repo';
import { classesRepo as repo } from './classes.repo';

export const classesService = {
  roster(ctx: TenantCtx, id: string) {
    return withTenant(ctx, async (db) => {
      if (!(await repo.inScope(db, ctx.tenantId, id, branchScope(ctx)))) throw notFound('Class');
      return repo.roster(db, ctx.tenantId, id);
    });
  },
  list(ctx: TenantCtx, past = false) {
    return withTenant(ctx, (db) =>
      repo.list(db, ctx.tenantId, ctx.kind === 'STAFF' ? branchScope(ctx) : null, ctx.memberId, past),
    );
  },
  mark(ctx: TenantCtx, id: string, memberId: string, attendance: ClassAttendance | null) {
    return withTenant(ctx, async (db) => {
      const item = await repo.lock(db, ctx.tenantId, id);
      if (!item || (!ctx.allBranches && !ctx.branchIds.includes(item.branchId))) throw notFound('Class');
      if (item.cancelled) throw new AppError('CONFLICT', 'This class was cancelled');
      if (!item.markable) throw new AppError('CONFLICT', 'Attendance opens 30 minutes before the class starts');
      if (!(await repo.mark(db, ctx.tenantId, id, memberId, attendance))) throw notFound('Confirmed booking');
      await audit(db, ctx.actor, {
        tenantId: ctx.tenantId,
        action: 'class.attendance',
        entityType: 'class',
        entityId: id,
        after: { memberId, attendance },
      });
    });
  },
  create(ctx: TenantCtx, input: ClassInput) {
    return withTenant(ctx, async (db) => {
      await branchesService.resolveBranch(db, ctx, input.branchId);
      if (Date.parse(input.startsAt) <= Date.now())
        throw new AppError('VALIDATION_FAILED', 'Choose a future start time');
      const item = await repo.create(db, ctx.tenantId, input);
      await audit(db, ctx.actor, {
        tenantId: ctx.tenantId,
        action: 'class.create',
        entityType: 'class',
        entityId: item.id,
        after: input,
      });
      return item;
    });
  },
  cancel(ctx: TenantCtx, id: string) {
    return withTenant(ctx, async (db) => {
      const item = await repo.lock(db, ctx.tenantId, id);
      if (!item || (!ctx.allBranches && !ctx.branchIds.includes(item.branchId))) throw notFound('Class');
      if (item.cancelled) return;
      if (!item.open) throw new AppError('CONFLICT', 'The class has started');
      await repo.cancel(db, ctx.tenantId, id);
      await audit(db, ctx.actor, { tenantId: ctx.tenantId, action: 'class.cancel', entityType: 'class', entityId: id });
    });
  },
  book(ctx: TenantCtx, id: string, memberId: string) {
    return withTenant(ctx, async (db) => {
      const item = await repo.lock(db, ctx.tenantId, id);
      if (!item) throw notFound('Class');
      if (!item.open) throw new AppError('CONFLICT', 'Reservations for this class are closed');
      const member = await membersService.requireMember(db, ctx.tenantId, memberId);
      if (member.status !== 'ACTIVE')
        throw new AppError('FORBIDDEN', 'Your member profile must be active to book a class');
      const current = await repo.booking(db, ctx.tenantId, id, memberId);
      if (current) return current;
      const { count } = await repo.booked(db, ctx.tenantId, id);
      const booking = await repo.addBooking(
        db,
        ctx.tenantId,
        id,
        memberId,
        count < item.capacity ? 'BOOKED' : 'WAITLISTED',
      );
      await audit(db, ctx.actor, {
        tenantId: ctx.tenantId,
        action: 'class.book',
        entityType: 'class',
        entityId: id,
        after: booking,
      });
      return booking;
    });
  },
  leave(ctx: TenantCtx, id: string, memberId: string) {
    return withTenant(ctx, async (db) => {
      const item = await repo.lock(db, ctx.tenantId, id);
      if (!item) throw notFound('Class');
      if (!item.open) throw new AppError('CONFLICT', 'Reservations for this class are closed');
      const booking = await repo.booking(db, ctx.tenantId, id, memberId);
      if (booking?.attendance) throw new AppError('CONFLICT', 'You are already checked in to this class');
      const removed = await repo.removeBooking(db, ctx.tenantId, id, memberId);
      if (!removed) return;
      const promoted = removed.status === 'BOOKED' ? await repo.promote(db, ctx.tenantId, id) : null;
      await audit(db, ctx.actor, {
        tenantId: ctx.tenantId,
        action: 'class.leave',
        entityType: 'class',
        entityId: id,
        after: promoted,
      });
    });
  },
};
