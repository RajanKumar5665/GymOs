import { sql, type Db } from '../../db/sql';

export interface GymSettings {
  memberAutoApprove: boolean;
  checkinCooldownMin: number;
  blockCheckinOnDues: boolean;
  renewalStartPolicy: 'CONTINUE' | 'TODAY';
  defaultDueDays: number;
  maxDiscountBpWithoutApproval: number;
  brandColor: string;
  memberCodePrefix: string;
}

const COLS = sql`member_auto_approve AS "memberAutoApprove", checkin_cooldown_min AS "checkinCooldownMin",
  block_checkin_on_dues AS "blockCheckinOnDues", renewal_start_policy AS "renewalStartPolicy",
  default_due_days AS "defaultDueDays", max_discount_bp_without_approval AS "maxDiscountBpWithoutApproval",
  brand_color AS "brandColor", member_code_prefix AS "memberCodePrefix"`;

export const settingsRepo = {
  async ensure(db: Db, tenantId: string) {
    await db.exec(sql`INSERT INTO gym.settings (tenant_id) VALUES ($1) ON CONFLICT DO NOTHING`, [tenantId]);
  },
  get(db: Db, tenantId: string) {
    return db.one<GymSettings>(sql`SELECT ${COLS} FROM gym.settings WHERE tenant_id = $1`, [tenantId]);
  },
  update(db: Db, tenantId: string, s: GymSettings) {
    return db.one<GymSettings>(
      sql`UPDATE gym.settings SET member_auto_approve = $2, checkin_cooldown_min = $3, block_checkin_on_dues = $4,
            renewal_start_policy = $5, default_due_days = $6, max_discount_bp_without_approval = $7, brand_color = $8,
            member_code_prefix = $9
          WHERE tenant_id = $1 RETURNING ${COLS}`,
      [
        tenantId,
        s.memberAutoApprove,
        s.checkinCooldownMin,
        s.blockCheckinOnDues,
        s.renewalStartPolicy,
        s.defaultDueDays,
        s.maxDiscountBpWithoutApproval,
        s.brandColor,
        s.memberCodePrefix,
      ],
    );
  },
};
