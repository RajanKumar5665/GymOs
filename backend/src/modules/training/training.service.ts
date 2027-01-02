import type {
  MemberTrainingBooking,
  TrainingBookingInput,
  TrainingBookingOutcome,
  TrainingDiary,
  TrainingPeriod,
} from '@gymos/shared';
import { displayIdentities } from '../../db/identity-display.repo';
import { withTenant } from '../../db/sql';
import { branchScope, type TenantCtx } from '../../lib/context';
import { todayInTenant } from '../../lib/dates';
import { AppError, notFound } from '../../lib/errors';
import { coachingService } from '../coaching/coaching.service';
import { membersService } from '../members/members.service';
import { audit } from '../platform/audit.repo';
import { trainingRepo as repo } from './training.repo';

/** Trainers see and change only their own diary. */
const ownOnly = (ctx: TenantCtx) => (ctx.roleKey === 'TRAINER' ? ctx.userId : null);

export const trainingService = {
  diary(ctx: TenantCtx, period: TrainingPeriod): Promise<TrainingDiary> {
    return withTenant(ctx, async (db) => {
      const filter = { ...period, timezone: ctx.timezone, branches: branchScope(ctx), trainerId: ownOnly(ctx) };
      const bookings = await repo.list(db, ctx.tenantId, filter);
      const earnings = await repo.earnings(db, ctx.tenantId, filter);
      const people = await displayIdentities(
        db,
        [...bookings, ...earnings].map((row) => row.identityId),
      );
      const name = (id: string) => people.get(id)?.fullName ?? 'Trainer';
      return {
        bookings: bookings.map(({ identityId, ...row }) => ({ ...row, trainerName: name(identityId) })),
        trainers: earnings
          .map(({ identityId, ...row }) => ({ ...row, trainerName: name(identityId) }))
          .sort((a, b) => a.trainerName.localeCompare(b.trainerName)),
      };
    });
  },

  mine(ctx: TenantCtx): Promise<MemberTrainingBooking[]> {
    return withTenant(ctx, async (db) => {
      const rows = await repo.upcomingForMember(db, ctx.tenantId, ctx.memberId!);
      const people = await displayIdentities(
        db,
        rows.map((row) => row.identityId),
      );
      return rows.map((row) => ({
        id: row.id,
        planId: row.planId,
        planName: row.planName,
        trainerId: row.trainerId,
        trainerName: people.get(row.identityId)?.fullName ?? 'Trainer',
        startsAt: row.startsAt,
        endsAt: row.endsAt,
        status: row.status,
      }));
    });
  },

  book(ctx: TenantCtx, input: TrainingBookingInput) {
    return withTenant(ctx, async (db) => {
      const own = ownOnly(ctx);
      if (own && input.trainerId !== own)
        throw new AppError('PERMISSION_DENIED', 'You can book only your own sessions');
      if (Date.parse(input.startsAt) <= Date.now()) throw new AppError('VALIDATION_FAILED', 'Choose a future time');
      const member = await membersService.getIn(db, ctx, input.memberId);
      if (member.status !== 'ACTIVE') throw new AppError('CONFLICT', 'This member is not active');
      if (!(await coachingService.isBranchTrainer(db, ctx, member.homeBranchId, input.trainerId)))
        throw new AppError('VALIDATION_FAILED', 'Choose an active trainer for the member’s branch');

      await repo.lockPeople(db, ctx.tenantId, input.trainerId, input.memberId);
      const pack = await coachingService.lockPack(db, ctx, input.memberId, input.planId);
      const date = todayInTenant(ctx.timezone, new Date(input.startsAt));
      if (date < pack.startsOn || date > pack.endsOn)
        throw new AppError('VALIDATION_FAILED', `This pack runs from ${pack.startsOn} to ${pack.endsOn}`);
      const { count } = await repo.openCount(db, ctx.tenantId, input.planId);
      if (pack.usedSessions + count >= pack.totalSessions)
        throw new AppError('CONFLICT', 'Every session in this pack is used or already booked');
      const endsAt = new Date(Date.parse(input.startsAt) + input.minutes * 60_000).toISOString();
      const clash = await repo.clash(db, ctx.tenantId, input, endsAt);
      if (clash)
        throw new AppError(
          'CONFLICT',
          clash.trainerBusy ? 'The trainer already has a session then' : 'The member already has a session then',
        );
      const { id } = await repo.insert(db, ctx.tenantId, input, endsAt, ctx.userId);
      await audit(db, ctx.actor, {
        tenantId: ctx.tenantId,
        action: 'training.book',
        entityType: 'training_booking',
        entityId: id,
        after: { ...input },
      });
      return { id };
    });
  },

  close(ctx: TenantCtx, id: string, { status }: TrainingBookingOutcome) {
    return withTenant(ctx, async (db) => {
      const own = ownOnly(ctx);
      const booking = await repo.lock(db, ctx.tenantId, id);
      if (!booking || (own && booking.trainerId !== own)) throw notFound('Session');
      await membersService.getIn(db, ctx, booking.memberId); // branch scope
      if (booking.status !== 'BOOKED') throw new AppError('CONFLICT', 'This session is already closed');
      if (status !== 'CANCELLED' && !booking.started)
        throw new AppError('CONFLICT', 'This session has not started yet');
      let commissionPaise = 0;
      if (status === 'COMPLETED') {
        const date = todayInTenant(ctx.timezone, new Date(booking.startsAt));
        await coachingService.logTrainingIn(db, ctx, booking.memberId, booking.planId, { date, notes: '' });
        commissionPaise = await repo.rate(db, ctx.tenantId, booking.trainerId);
      }
      await repo.close(db, ctx.tenantId, id, status, commissionPaise);
      await audit(db, ctx.actor, {
        tenantId: ctx.tenantId,
        action: 'training.close',
        entityType: 'training_booking',
        entityId: id,
        before: { status: booking.status },
        after: { status, commissionPaise },
      });
      return { status, commissionPaise };
    });
  },

  setRate(ctx: TenantCtx, trainerId: string, sessionPaise: number) {
    return withTenant(ctx, async (db) => {
      if (!(await repo.isTrainer(db, ctx.tenantId, trainerId))) throw notFound('Trainer');
      const before = await repo.rate(db, ctx.tenantId, trainerId);
      await repo.setRate(db, ctx.tenantId, trainerId, sessionPaise);
      await audit(db, ctx.actor, {
        tenantId: ctx.tenantId,
        action: 'training.rate',
        entityType: 'user',
        entityId: trainerId,
        before: { sessionPaise: before },
        after: { sessionPaise },
      });
      return { sessionPaise };
    });
  },
};
