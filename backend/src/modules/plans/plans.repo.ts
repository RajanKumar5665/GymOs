import type { MembershipPlan } from '@gymos/shared';
import { sql, type Db } from '../../db/sql';

const COLS = sql`id, name, duration_days AS "durationDays", price_paise AS "pricePaise", gst_rate_bp AS "gstRateBp",
  price_includes_gst AS "priceIncludesGst", max_freeze_days AS "maxFreezeDays", max_freezes AS "maxFreezes", is_active AS "isActive"`;

export type PlanInput = Omit<MembershipPlan, 'id'>;

export const plansRepo = {
  list(db: Db, tenantId: string, activeOnly: boolean) {
    return db.many<MembershipPlan>(
      sql`SELECT ${COLS} FROM gym.membership_plans WHERE tenant_id = $1 AND ($2 = false OR is_active) ORDER BY is_active DESC, duration_days, price_paise`,
      [tenantId, activeOnly],
    );
  },
  get(db: Db, tenantId: string, id: string) {
    return db.maybeOne<MembershipPlan>(sql`SELECT ${COLS} FROM gym.membership_plans WHERE tenant_id = $1 AND id = $2`, [
      tenantId,
      id,
    ]);
  },
  insert(db: Db, tenantId: string, p: PlanInput) {
    return db.one<MembershipPlan>(
      sql`INSERT INTO gym.membership_plans (tenant_id, name, duration_days, price_paise, gst_rate_bp, price_includes_gst, max_freeze_days, max_freezes, is_active)
          VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
          RETURNING ${COLS}`,
      [
        tenantId,
        p.name,
        p.durationDays,
        p.pricePaise,
        p.gstRateBp,
        p.priceIncludesGst,
        p.maxFreezeDays,
        p.maxFreezes,
        p.isActive,
      ],
    );
  },
  /** Provisioning seed: idempotent by name. */
  async insertIfMissing(db: Db, tenantId: string, p: PlanInput) {
    await db.exec(
      sql`INSERT INTO gym.membership_plans (tenant_id, name, duration_days, price_paise, gst_rate_bp, price_includes_gst, max_freeze_days, max_freezes, is_active)
          VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) ON CONFLICT (tenant_id, name) DO NOTHING`,
      [
        tenantId,
        p.name,
        p.durationDays,
        p.pricePaise,
        p.gstRateBp,
        p.priceIncludesGst,
        p.maxFreezeDays,
        p.maxFreezes,
        p.isActive,
      ],
    );
  },
  update(db: Db, tenantId: string, id: string, p: PlanInput) {
    return db.one<MembershipPlan>(
      sql`UPDATE gym.membership_plans SET name = $3, duration_days = $4, price_paise = $5, gst_rate_bp = $6, price_includes_gst = $7,
                                          max_freeze_days = $8, max_freezes = $9, is_active = $10
          WHERE tenant_id = $1 AND id = $2 RETURNING ${COLS}`,
      [
        tenantId,
        id,
        p.name,
        p.durationDays,
        p.pricePaise,
        p.gstRateBp,
        p.priceIncludesGst,
        p.maxFreezeDays,
        p.maxFreezes,
        p.isActive,
      ],
    );
  },
};
