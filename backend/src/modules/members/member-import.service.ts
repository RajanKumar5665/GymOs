/** CSV migration: profiles plus the running membership and unpaid balance from the gym's old system. */
import type { MemberImportInput } from '@gymos/shared';
import { withTenant } from '../../db/sql';
import type { TenantCtx } from '../../lib/context';
import { addDays, todayInTenant } from '../../lib/dates';
import { AppError } from '../../lib/errors';
import { billingService } from '../billing/billing.service';
import { branchesService } from '../branches/branches.service';
import { membershipsService } from '../memberships/memberships.service';
import { entitlements } from '../platform/entitlements.repo';
import { plansService } from '../plans/plans.service';
import { settingsRepo } from '../settings/settings.repo';
import { membersService } from './members.service';

export async function importMembers(ctx: TenantCtx, input: MemberImportInput) {
  const modules = await entitlements.modules(ctx.tenantId);
  if (input.members.some((row) => row.plan) && modules.memberships !== 'ENABLED')
    throw new AppError('MODULE_DISABLED', 'Turn on Memberships to import plans');
  if (input.members.some((row) => row.duePaise) && modules.billing !== 'ENABLED')
    throw new AppError('MODULE_DISABLED', 'Turn on Billing to import balances');
  return withTenant(ctx, async (db) => {
    const branch = await branchesService.resolveBranch(db, ctx, input.homeBranchId);
    const today = todayInTenant(ctx.timezone);
    const plans = await plansService.activeIn(db, ctx.tenantId);
    const { defaultDueDays } = await settingsRepo.get(db, ctx.tenantId);
    let memberships = 0;
    let openingDuePaise = 0;
    for (const [index, row] of input.members.entries()) {
      try {
        const { plan: planName, planEndsOn, duePaise, ...profile } = row;
        const { id } = await membersService.createIn(db, ctx, {
          ...profile,
          source: 'IMPORT',
          tags: [],
          homeBranchId: branch.id,
        });
        if (planName && planEndsOn) {
          const matches = plans.filter((plan) => plan.name.trim().toLowerCase() === planName.toLowerCase());
          if (matches.length !== 1)
            throw new AppError(
              'VALIDATION_FAILED',
              matches.length ? `More than one plan is named "${planName}"` : `No active plan is named "${planName}"`,
            );
          await membershipsService.importIn(db, ctx, id, matches[0]!, planEndsOn);
          memberships++;
        }
        if (duePaise) {
          // Tax was charged by the old system, so the carried balance adds no GST.
          await billingService.createInvoice(db, ctx, {
            branch,
            member: { id, fullName: profile.fullName },
            invoiceDate: today,
            dueDate: addDays(today, defaultDueDays),
            lines: [
              {
                description: 'Opening balance from previous records',
                hsnSac: '999723',
                unitPricePaise: duePaise,
                quantity: 1,
                discountPaise: 0,
                gstRateBp: 0,
                priceIncludesGst: true,
                refType: 'OTHER',
                refId: null,
              },
            ],
          });
          openingDuePaise += duePaise;
        }
      } catch (error) {
        if (error instanceof AppError) throw new AppError(error.code, `Member ${index + 1}: ${error.message}`);
        throw error;
      }
    }
    return { imported: input.members.length, memberships, openingDuePaise };
  });
}
