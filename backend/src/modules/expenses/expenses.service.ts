import type { ExpenseInput, ExpensePeriod } from '@gymos/shared';
import { withTenant } from '../../db/sql';
import { branchScope, type TenantCtx } from '../../lib/context';
import { todayInTenant } from '../../lib/dates';
import { AppError, notFound } from '../../lib/errors';
import { branchesService } from '../branches/branches.service';
import { audit } from '../platform/audit.repo';
import { expensesRepo as repo } from './expenses.repo';

export const expensesService = {
  list(ctx: TenantCtx, period: ExpensePeriod) {
    return withTenant(ctx, async (db) => {
      const scope = branchScope(ctx);
      return {
        ...(await repo.totals(db, ctx.tenantId, scope, period)),
        entries: await repo.list(db, ctx.tenantId, scope, period),
      };
    });
  },
  create(ctx: TenantCtx, input: ExpenseInput) {
    return withTenant(ctx, async (db) => {
      if (input.occurredOn > todayInTenant(ctx.timezone))
        throw new AppError('VALIDATION_FAILED', 'Expense date cannot be in the future');
      await branchesService.resolveBranch(db, ctx, input.branchId);
      const expense = await repo.create(db, ctx.tenantId, input);
      await audit(db, ctx.actor, {
        tenantId: ctx.tenantId,
        action: 'expense.create',
        entityType: 'expense',
        entityId: expense.id,
        after: input,
      });
      return expense;
    });
  },
  void(ctx: TenantCtx, id: string, reason: string) {
    return withTenant(ctx, async (db) => {
      const expense = await repo.lock(db, ctx.tenantId, id);
      if (!expense || (!ctx.allBranches && !ctx.branchIds.includes(expense.branchId))) throw notFound('Expense');
      if (expense.voidedAt) return;
      await repo.void(db, ctx.tenantId, id, reason);
      await audit(db, ctx.actor, {
        tenantId: ctx.tenantId,
        action: 'expense.void',
        entityType: 'expense',
        entityId: id,
        after: { reason },
      });
    });
  },
};
