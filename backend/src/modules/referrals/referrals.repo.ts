import type { Referral } from '@gymos/shared';
import { sql, type Db } from '../../db/sql';

const SELECT = sql`
  SELECT m.id AS "memberId", m.full_name AS "memberName", m.created_at AS "joinedAt",
    r.id AS "referrerId", r.full_name AS "referrerName",
    w.bonus_days AS "bonusDays", w.awarded_at AS "awardedAt",
    CASE
      WHEN w.awarded_at IS NOT NULL THEN 'AWARDED'
      WHEN NOT EXISTS (
        SELECT 1 FROM gym.memberships s
        JOIN gym.invoices i ON i.tenant_id = s.tenant_id AND i.id = s.invoice_id
        WHERE s.tenant_id = m.tenant_id AND s.member_id = m.id AND s.status <> 'CANCELLED'
          AND i.status = 'PAID' AND i.total_paise > 0
      ) THEN 'WAITING_PAYMENT'
      WHEN r.status <> 'ACTIVE' OR NOT EXISTS (
        SELECT 1 FROM gym.memberships s
        WHERE s.tenant_id = r.tenant_id AND s.member_id = r.id AND s.status <> 'CANCELLED' AND s.end_date >= $2::date
      ) THEN 'REFERRER_INACTIVE'
      ELSE 'READY'
    END AS state
  FROM gym.members m
  JOIN gym.members r ON r.tenant_id = m.tenant_id AND r.id = m.referred_by_member_id
  LEFT JOIN gym.referral_rewards w ON w.tenant_id = m.tenant_id AND w.referred_member_id = m.id
  WHERE m.tenant_id = $1 AND ($3::uuid[] IS NULL OR m.home_branch_id = ANY($3))`;

export const referralsRepo = {
  list(db: Db, tenantId: string, today: string, branches: string[] | null) {
    return db.many<Referral>(sql`${SELECT} ORDER BY m.created_at DESC, m.id LIMIT 200`, [tenantId, today, branches]);
  },
  get(db: Db, tenantId: string, today: string, branches: string[] | null, memberId: string) {
    return db.maybeOne<Referral>(sql`${SELECT} AND m.id = $4`, [tenantId, today, branches, memberId]);
  },
  lockMember(db: Db, tenantId: string, id: string) {
    return db.exec(sql`SELECT id FROM gym.members WHERE tenant_id = $1 AND id = $2 FOR UPDATE`, [tenantId, id]);
  },
  async bonusDays(db: Db, tenantId: string) {
    return (
      await db.one<{ days: number }>(sql`SELECT referral_bonus_days AS days FROM gym.settings WHERE tenant_id = $1`, [
        tenantId,
      ])
    ).days;
  },
  setBonusDays(db: Db, tenantId: string, days: number) {
    return db.exec(sql`UPDATE gym.settings SET referral_bonus_days = $2 WHERE tenant_id = $1`, [tenantId, days]);
  },
  insertReward(db: Db, tenantId: string, r: Referral, membershipId: string, days: number) {
    return db.exec(
      sql`INSERT INTO gym.referral_rewards (tenant_id, referred_member_id, referrer_member_id, membership_id, bonus_days)
          VALUES ($1, $2, $3, $4, $5)`,
      [tenantId, r.memberId, r.referrerId, membershipId, days],
    );
  },
};
