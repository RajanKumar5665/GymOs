import { withTenant } from '../../db/sql';
import type { TenantCtx } from '../../lib/context';
import { AppError } from '../../lib/errors';
import { membersService } from '../members/members.service';
import { progressRepo } from './progress.repo';

interface MeasurementInput {
  measuredOn: string;
  weightKg?: number;
  heightCm?: number;
  bodyFatPercent?: number;
}

export const progressService = {
  list(ctx: TenantCtx, memberId: string) {
    return withTenant(ctx, async (db) => {
      if (ctx.kind === 'STAFF') await membersService.getIn(db, ctx, memberId);
      return progressRepo.list(db, ctx.tenantId, memberId);
    });
  },

  add(ctx: TenantCtx, memberId: string, input: MeasurementInput) {
    if (input.weightKg === undefined && input.heightCm === undefined && input.bodyFatPercent === undefined) {
      throw new AppError('VALIDATION_FAILED', 'Enter at least one measurement');
    }
    return withTenant(ctx, async (db) => {
      if (ctx.kind === 'STAFF') await membersService.getIn(db, ctx, memberId);
      return progressRepo.insert(db, ctx.tenantId, {
        memberId,
        measuredOn: input.measuredOn,
        weightG: input.weightKg === undefined ? null : Math.round(input.weightKg * 1000),
        heightMm: input.heightCm === undefined ? null : Math.round(input.heightCm * 10),
        bodyFatBp: input.bodyFatPercent === undefined ? null : Math.round(input.bodyFatPercent * 100),
        recordedBy: ctx.userId,
      });
    });
  },
};

/** Mifflin–St Jeor BMR (kcal/day) and TDEE. Pure – also mirrored in the mobile app. */
export function bmr(sex: 'MALE' | 'FEMALE', weightKg: number, heightCm: number, ageYears: number): number {
  return Math.round(10 * weightKg + 6.25 * heightCm - 5 * ageYears + (sex === 'MALE' ? 5 : -161));
}
