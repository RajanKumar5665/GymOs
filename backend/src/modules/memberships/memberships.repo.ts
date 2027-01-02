import type { Membership, MembershipStatus } from '@gymos/shared';
import { sql, type Db } from '../../db/sql';

const COLS = sql`ms.id, ms.member_id AS "memberId", ms.plan_id AS "planId", ms.plan_snapshot->>'name' AS "planName",
  ms.start_date AS "startDate", ms.end_date AS "endDate", ms.status, ms.invoice_id AS "invoiceId", ms.created_at AS "createdAt",
  COALESCE(fz.days, 0) AS "frozenDays", COALESCE(fz.n, 0) AS "freezeCount"`;

const FREEZE_JOIN = sql`LEFT JOIN LATERAL (
    SELECT sum(f.end_date - f.start_date + 1)::int AS days, count(*)::int AS n
    FROM gym.membership_freezes f WHERE f.tenant_id = ms.tenant_id AND f.membership_id = ms.id
  ) fz ON true`;

export interface PlanSnapshot {
  name: string;
  durationDays: number;
  pricePaise: number;
  gstRateBp: number;
  maxFreezeDays: number;
  maxFreezes: number;
}

export interface LockedMembership {
  id: string;
  memberId: string;
  status: MembershipStatus;
  startDate: string;
  endDate: string;
  invoiceId: string | null;
  planSnapshot: PlanSnapshot;
}

export const membershipsRepo = {
  listForMember(db: Db, tenantId: string, memberId: string) {
    return db.many<Membership>(
      sql`SELECT ${COLS} FROM gym.memberships ms ${FREEZE_JOIN}
          WHERE ms.tenant_id = $1 AND ms.member_id = $2 ORDER BY ms.start_date DESC, ms.created_at DESC`,
      [tenantId, memberId],
    );
  },

  get(db: Db, tenantId: string, id: string) {
    return db.maybeOne<Membership>(
      sql`SELECT ${COLS} FROM gym.memberships ms ${FREEZE_JOIN} WHERE ms.tenant_id = $1 AND ms.id = $2`,
      [tenantId, id],
    );
  },

  lock(db: Db, tenantId: string, id: string) {
    return db.maybeOne<LockedMembership>(
      sql`SELECT id, member_id AS "memberId", status, start_date AS "startDate", end_date AS "endDate",
                 invoice_id AS "invoiceId", plan_snapshot AS "planSnapshot"
          FROM gym.memberships WHERE tenant_id = $1 AND id = $2 FOR UPDATE`,
      [tenantId, id],
    );
  },

  /** Latest end date among non-cancelled memberships (for "continue from" renewals). */
  async latestEnd(db: Db, tenantId: string, memberId: string): Promise<string | null> {
    const r = await db.one<{ end: string | null }>(
      sql`SELECT max(end_date)::text AS end FROM gym.memberships
          WHERE tenant_id = $1 AND member_id = $2 AND status <> 'CANCELLED'`,
      [tenantId, memberId],
    );
    return r.end;
  },

  lockLatestRunning(db: Db, tenantId: string, memberId: string, today: string) {
    return db.maybeOne<{ id: string; endDate: string }>(
      sql`SELECT id, end_date AS "endDate" FROM gym.memberships
          WHERE tenant_id = $1 AND member_id = $2 AND status <> 'CANCELLED' AND end_date >= $3::date
          ORDER BY end_date DESC LIMIT 1 FOR UPDATE`,
      [tenantId, memberId, today],
    );
  },

  async overlaps(db: Db, tenantId: string, memberId: string, start: string, end: string): Promise<boolean> {
    const r = await db.one<{ x: boolean }>(
      sql`SELECT EXISTS (SELECT 1 FROM gym.memberships WHERE tenant_id = $1 AND member_id = $2 AND status <> 'CANCELLED'
                         AND daterange(start_date, end_date, '[]') && daterange($3::date, $4::date, '[]')) AS x`,
      [tenantId, memberId, start, end],
    );
    return r.x;
  },

  insert(
    db: Db,
    tenantId: string,
    m: {
      memberId: string;
      planId: string;
      planSnapshot: PlanSnapshot;
      startDate: string;
      endDate: string;
      status: MembershipStatus;
      invoiceId: string | null;
      renewedFromId: string | null;
      createdBy: string | null;
    },
  ) {
    return db.one<{ id: string }>(
      sql`INSERT INTO gym.memberships (tenant_id, member_id, plan_id, plan_snapshot, start_date, end_date, status, invoice_id, renewed_from_id, created_by)
          VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING id`,
      [
        tenantId,
        m.memberId,
        m.planId,
        JSON.stringify(m.planSnapshot),
        m.startDate,
        m.endDate,
        m.status,
        m.invoiceId,
        m.renewedFromId,
        m.createdBy,
      ],
    );
  },

  latestId(db: Db, tenantId: string, memberId: string) {
    return db.maybeOne<{ id: string }>(
      sql`SELECT id FROM gym.memberships WHERE tenant_id = $1 AND member_id = $2 AND status <> 'CANCELLED' ORDER BY end_date DESC LIMIT 1`,
      [tenantId, memberId],
    );
  },

  freezeStats(db: Db, tenantId: string, membershipId: string) {
    return db.one<{ days: number; count: number }>(
      sql`SELECT COALESCE(sum(end_date - start_date + 1), 0)::int AS days, count(*)::int AS count
          FROM gym.membership_freezes WHERE tenant_id = $1 AND membership_id = $2`,
      [tenantId, membershipId],
    );
  },

  async freezeOverlaps(db: Db, tenantId: string, membershipId: string, start: string, end: string) {
    const r = await db.one<{ x: boolean }>(
      sql`SELECT EXISTS (SELECT 1 FROM gym.membership_freezes WHERE tenant_id = $1 AND membership_id = $2
                         AND daterange(start_date, end_date, '[]') && daterange($3::date, $4::date, '[]')) AS x`,
      [tenantId, membershipId, start, end],
    );
    return r.x;
  },

  async insertFreeze(
    db: Db,
    tenantId: string,
    f: { membershipId: string; startDate: string; endDate: string; reason: string | null; createdBy: string | null },
  ) {
    await db.exec(
      sql`INSERT INTO gym.membership_freezes (tenant_id, membership_id, start_date, end_date, reason, created_by)
          VALUES ($1, $2, $3, $4, $5, $6)`,
      [tenantId, f.membershipId, f.startDate, f.endDate, f.reason, f.createdBy],
    );
  },

  /** Current or future freeze (the one an "unfreeze" acts on). */
  openFreeze(db: Db, tenantId: string, membershipId: string, today: string) {
    return db.maybeOne<{ id: string; startDate: string; endDate: string }>(
      sql`SELECT id, start_date AS "startDate", end_date AS "endDate" FROM gym.membership_freezes
          WHERE tenant_id = $1 AND membership_id = $2 AND end_date >= $3::date
          ORDER BY start_date LIMIT 1`,
      [tenantId, membershipId, today],
    );
  },

  async deleteFreeze(db: Db, tenantId: string, id: string) {
    await db.exec(sql`DELETE FROM gym.membership_freezes WHERE tenant_id = $1 AND id = $2`, [tenantId, id]);
  },

  async setFreezeEnd(db: Db, tenantId: string, id: string, endDate: string) {
    await db.exec(sql`UPDATE gym.membership_freezes SET end_date = $3 WHERE tenant_id = $1 AND id = $2`, [
      tenantId,
      id,
      endDate,
    ]);
  },

  async setEndDate(db: Db, tenantId: string, id: string, endDate: string) {
    await db.exec(sql`UPDATE gym.memberships SET end_date = $3 WHERE tenant_id = $1 AND id = $2`, [
      tenantId,
      id,
      endDate,
    ]);
  },

  async shiftDates(db: Db, tenantId: string, ids: string[], days: number) {
    await db.exec(
      sql`UPDATE gym.memberships SET start_date = start_date + $3::int, end_date = end_date + $3::int
          WHERE tenant_id = $1 AND id = ANY($2::uuid[])`,
      [tenantId, ids, days],
    );
  },

  async cancel(db: Db, tenantId: string, id: string, reason: string) {
    await db.exec(
      sql`UPDATE gym.memberships SET status = 'CANCELLED', cancelled_at = now(), cancel_reason = $3 WHERE tenant_id = $1 AND id = $2`,
      [tenantId, id, reason],
    );
  },

  /** Recompute status from dates + freezes. Optional memberId narrows the update. Returns rows changed. */
  refreshStatuses(db: Db, tenantId: string, today: string, memberId: string | null = null) {
    return db.exec(
      sql`UPDATE gym.memberships ms SET status = s.new_status
          FROM (
            SELECT m.id,
                   CASE WHEN EXISTS (SELECT 1 FROM gym.membership_freezes f
                                     WHERE f.tenant_id = m.tenant_id AND f.membership_id = m.id
                                       AND $2::date BETWEEN f.start_date AND f.end_date) THEN 'FROZEN'
                        WHEN m.start_date > $2::date THEN 'UPCOMING'
                        WHEN m.end_date < $2::date THEN 'EXPIRED'
                        ELSE 'ACTIVE' END AS new_status
            FROM gym.memberships m
            WHERE m.tenant_id = $1 AND m.status <> 'CANCELLED' AND ($3::uuid IS NULL OR m.member_id = $3)
          ) s
          WHERE ms.tenant_id = $1 AND ms.id = s.id AND ms.status <> s.new_status`,
      [tenantId, today, memberId],
    );
  },

  /** Membership that covers `today` (for check-in), plus whether today is frozen. */
  coveringToday(db: Db, tenantId: string, memberId: string, today: string) {
    return db.maybeOne<{ id: string; endDate: string; planName: string; frozen: boolean }>(
      sql`SELECT ms.id, ms.end_date AS "endDate", ms.plan_snapshot->>'name' AS "planName",
                 EXISTS (SELECT 1 FROM gym.membership_freezes f WHERE f.tenant_id = ms.tenant_id AND f.membership_id = ms.id
                         AND $3::date BETWEEN f.start_date AND f.end_date) AS frozen
          FROM gym.memberships ms
          WHERE ms.tenant_id = $1 AND ms.member_id = $2 AND ms.status <> 'CANCELLED'
            AND ms.start_date <= $3::date AND ms.end_date >= $3::date
          ORDER BY ms.end_date DESC LIMIT 1`,
      [tenantId, memberId, today],
    );
  },

  history(db: Db, tenantId: string, memberId: string, today: string) {
    return db.one<{ hasUpcoming: boolean; hasExpired: boolean }>(
      sql`SELECT COALESCE(bool_or(start_date > $3::date), false) AS "hasUpcoming",
                 COALESCE(bool_or(end_date < $3::date), false) AS "hasExpired"
          FROM gym.memberships WHERE tenant_id = $1 AND member_id = $2 AND status <> 'CANCELLED'`,
      [tenantId, memberId, today],
    );
  },

  /** Active memberships ending within [today, today+days] with no renewal bought yet. */
  expiring(db: Db, tenantId: string, today: string, days: number, branchScope: string[] | null, limit = 50) {
    return db.many<{
      membershipId: string;
      memberId: string;
      fullName: string;
      phone: string;
      endDate: string;
      planName: string;
    }>(
      sql`SELECT ms.id AS "membershipId", m.id AS "memberId", m.full_name AS "fullName", m.phone, ms.end_date AS "endDate",
                 ms.plan_snapshot->>'name' AS "planName"
          FROM gym.memberships ms
          JOIN gym.members m ON m.tenant_id = ms.tenant_id AND m.id = ms.member_id
          WHERE ms.tenant_id = $1 AND ms.status IN ('ACTIVE','FROZEN') AND m.status = 'ACTIVE'
            AND ms.end_date BETWEEN $2::date AND $2::date + $3::int
            AND ($4::uuid[] IS NULL OR m.home_branch_id = ANY($4::uuid[]))
            AND NOT EXISTS (SELECT 1 FROM gym.memberships nx
                            WHERE nx.tenant_id = ms.tenant_id AND nx.member_id = ms.member_id AND nx.id <> ms.id
                              AND nx.status <> 'CANCELLED' AND nx.start_date > ms.end_date - 1)
          ORDER BY ms.end_date, m.full_name LIMIT $5`,
      [tenantId, today, days, branchScope, limit],
    );
  },

  async countActive(db: Db, tenantId: string, today: string, branchScope: string[] | null) {
    const r = await db.one<{ n: number }>(
      sql`SELECT count(DISTINCT ms.member_id)::int AS n FROM gym.memberships ms
          JOIN gym.members m ON m.tenant_id = ms.tenant_id AND m.id = ms.member_id
          WHERE ms.tenant_id = $1 AND ms.status IN ('ACTIVE','FROZEN') AND ms.start_date <= $2::date AND ms.end_date >= $2::date
            AND m.status = 'ACTIVE' AND ($3::uuid[] IS NULL OR m.home_branch_id = ANY($3::uuid[]))`,
      [tenantId, today, branchScope],
    );
    return r.n;
  },

  /** Memberships linked to an invoice (void → cancel). */
  byInvoice(db: Db, tenantId: string, invoiceId: string) {
    return db.many<{ id: string }>(
      sql`SELECT id FROM gym.memberships WHERE tenant_id = $1 AND invoice_id = $2 AND status <> 'CANCELLED'`,
      [tenantId, invoiceId],
    );
  },
};
