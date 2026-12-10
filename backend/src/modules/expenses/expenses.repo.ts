import type { Expense, ExpenseInput, ExpensePeriod } from '@gymos/shared';
import { sql, type Db } from '../../db/sql';

const fields = sql`e.id, e.branch_id AS "branchId", e.occurred_on::text AS "occurredOn", e.category,
  e.description, e.amount_paise AS "amountPaise", e.voided_at AS "voidedAt", e.void_reason AS "voidReason"`;

export const expensesRepo = {
  list(db: Db, tenant: string, branches: string[] | null, period: ExpensePeriod) {
    return db.many<Expense>(
      sql`
      SELECT ${fields}, b.name AS "branchName" FROM gym.expenses e
      JOIN gym.branches b ON b.tenant_id = e.tenant_id AND b.id = e.branch_id
      WHERE e.tenant_id = $1 AND ($2::uuid[] IS NULL OR e.branch_id = ANY($2))
        AND e.occurred_on BETWEEN $3 AND $4
      ORDER BY e.occurred_on DESC, e.id DESC LIMIT 250`,
      [tenant, branches, period.from, period.to],
    );
  },
  totals(db: Db, tenant: string, branches: string[] | null, period: ExpensePeriod) {
    return db.one<{ totalPaise: number; count: number }>(
      sql`
      SELECT COALESCE(sum(amount_paise) FILTER (WHERE voided_at IS NULL), 0)::bigint AS "totalPaise",
        count(*)::int AS count
      FROM gym.expenses WHERE tenant_id = $1 AND ($2::uuid[] IS NULL OR branch_id = ANY($2))
        AND occurred_on BETWEEN $3 AND $4`,
      [tenant, branches, period.from, period.to],
    );
  },
  create(db: Db, tenant: string, input: ExpenseInput) {
    return db.one<{ id: string }>(
      sql`INSERT INTO gym.expenses
      (tenant_id, branch_id, occurred_on, category, description, amount_paise)
      VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
      [tenant, input.branchId, input.occurredOn, input.category, input.description, input.amountPaise],
    );
  },
  lock(db: Db, tenant: string, id: string) {
    return db.maybeOne<{ branchId: string; voidedAt: string | null }>(
      sql`SELECT branch_id AS "branchId", voided_at AS "voidedAt"
      FROM gym.expenses WHERE tenant_id = $1 AND id = $2 FOR UPDATE`,
      [tenant, id],
    );
  },
  void(db: Db, tenant: string, id: string, reason: string) {
    return db.exec(
      sql`UPDATE gym.expenses SET voided_at = now(), void_reason = $3
      WHERE tenant_id = $1 AND id = $2`,
      [tenant, id, reason],
    );
  },
};
