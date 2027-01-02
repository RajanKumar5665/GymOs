import type { Member, MemberSummary } from '@gymos/shared';
import { Params, sql, type Db } from '../../db/sql';
import type { Cursor } from '../../lib/pagination';

/** Columns + lateral joins shared by list and detail. `$2` must be "today" (tenant timezone). */
const SUMMARY_SELECT = sql`
  SELECT m.id, m.member_code AS "memberCode", m.full_name AS "fullName", m.phone, m.email::text AS email, m.status,
         m.home_branch_id AS "homeBranchId", m.tags, m.created_at AS "createdAt",
         cm.membership AS "currentMembership",
         COALESCE(d.due, 0)::bigint AS "duePaise",
         la.last AS "lastCheckInAt"`;

const SUMMARY_JOINS = sql`
  LEFT JOIN LATERAL (
    SELECT json_build_object('id', ms.id, 'planName', ms.plan_snapshot->>'name', 'endDate', ms.end_date,
                             'status', ms.status) AS membership, ms.end_date, ms.status
    FROM gym.memberships ms
    WHERE ms.tenant_id = m.tenant_id AND ms.member_id = m.id AND ms.status <> 'CANCELLED'
    ORDER BY (ms.start_date <= $2::date AND ms.end_date >= $2::date) DESC, ms.end_date DESC
    LIMIT 1
  ) cm ON true
  LEFT JOIN LATERAL (
    SELECT sum(i.total_paise - i.paid_paise) AS due FROM gym.invoices i
    WHERE i.tenant_id = m.tenant_id AND i.member_id = m.id AND i.status IN ('ISSUED','PARTIALLY_PAID')
  ) d ON true
  LEFT JOIN LATERAL (
    SELECT max(a.checked_in_at) AS last FROM gym.attendance a
    WHERE a.tenant_id = m.tenant_id AND a.member_id = m.id AND a.outcome IN ('ALLOWED','ALLOWED_WITH_WARNING')
  ) la ON true`;

export interface MemberFilters {
  q?: string;
  status?: string;
  membership?: 'ACTIVE' | 'EXPIRING' | 'EXPIRED' | 'NONE';
  branchId?: string;
  branchScope: string[] | null;
  cursor: Cursor | null;
  limit: number;
}

export const membersRepo = {
  list(db: Db, tenantId: string, today: string, f: MemberFilters) {
    const ps = new Params(tenantId, today);
    const where = ['m.tenant_id = $1'];
    where.push(f.status ? `m.status = ${ps.add(f.status)}` : `m.status <> 'ARCHIVED'`);
    if (f.q) {
      const like = ps.add(`%${f.q.replace(/[%_\\]/g, '\\$&')}%`);
      const digits = f.q.replace(/\D/g, '');
      where.push(
        `(m.full_name ILIKE ${like} OR m.member_code ILIKE ${like}${digits.length >= 4 ? ` OR m.phone LIKE ${ps.add(`%${digits}%`)}` : ''})`,
      );
    }
    if (f.branchId) where.push(`m.home_branch_id = ${ps.add(f.branchId)}`);
    if (f.branchScope) where.push(`m.home_branch_id = ANY(${ps.add(f.branchScope)}::uuid[])`);
    if (f.membership === 'ACTIVE') where.push(`cm.status IN ('ACTIVE','FROZEN') AND cm.end_date >= $2::date`);
    if (f.membership === 'EXPIRING')
      where.push(`cm.status = 'ACTIVE' AND cm.end_date BETWEEN $2::date AND $2::date + 7`);
    if (f.membership === 'EXPIRED') where.push(`(cm.status = 'EXPIRED' OR cm.end_date < $2::date)`);
    if (f.membership === 'NONE') where.push(`cm.membership IS NULL`);
    if (f.cursor)
      where.push(`(m.created_at, m.id) < (${ps.add(f.cursor.createdAt)}::timestamptz, ${ps.add(f.cursor.id)}::uuid)`);
    const limit = ps.add(f.limit + 1);
    return db.many<MemberSummary>(
      `${SUMMARY_SELECT} FROM gym.members m ${SUMMARY_JOINS}
       WHERE ${where.join(' AND ')}
       ORDER BY m.created_at DESC, m.id DESC LIMIT ${limit}`,
      ps.values,
    );
  },

  get(db: Db, tenantId: string, today: string, id: string) {
    return db.maybeOne<Member>(
      sql`${SUMMARY_SELECT}, m.gender, m.date_of_birth AS "dateOfBirth", m.source, m.emergency_contact AS "emergencyContact",
                             m.notes, (m.user_id IS NOT NULL) AS "hasApp"
          FROM gym.members m ${SUMMARY_JOINS}
          WHERE m.tenant_id = $1 AND m.id = $3`,
      [tenantId, today, id],
    );
  },

  basic(db: Db, tenantId: string, id: string) {
    return db.maybeOne<{
      id: string;
      fullName: string;
      phone: string;
      email: string | null;
      status: string;
      homeBranchId: string;
      userId: string | null;
      memberCode: string;
    }>(
      sql`SELECT id, full_name AS "fullName", phone, email::text AS email, status, home_branch_id AS "homeBranchId",
                 user_id AS "userId", member_code AS "memberCode"
          FROM gym.members WHERE tenant_id = $1 AND id = $2`,
      [tenantId, id],
    );
  },

  findActiveByPhone(db: Db, tenantId: string, phone: string) {
    return db.maybeOne<{ id: string; userId: string | null; status: string; fullName: string }>(
      sql`SELECT id, user_id AS "userId", status, full_name AS "fullName" FROM gym.members
          WHERE tenant_id = $1 AND phone = $2 AND status <> 'ARCHIVED'`,
      [tenantId, phone],
    );
  },

  async countActive(db: Db, tenantId: string) {
    return (
      await db.one<{ n: number }>(
        sql`SELECT count(*)::int AS n FROM gym.members WHERE tenant_id = $1 AND status <> 'ARCHIVED'`,
        [tenantId],
      )
    ).n;
  },

  /** Atomically allocate the next member code (row lock on settings). */
  async nextMemberCode(db: Db, tenantId: string) {
    const r = await db.one<{ prefix: string; n: number }>(
      sql`UPDATE gym.settings SET next_member_number = next_member_number + 1
          WHERE tenant_id = $1 RETURNING member_code_prefix AS prefix, next_member_number - 1 AS n`,
      [tenantId],
    );
    return `${r.prefix}-${String(r.n).padStart(5, '0')}`;
  },

  insert(
    db: Db,
    tenantId: string,
    m: {
      memberCode: string;
      homeBranchId: string;
      fullName: string;
      phone: string;
      email?: string | null;
      gender?: string | null;
      dateOfBirth?: string | null;
      source?: string | null;
      tags?: string[];
      emergencyContact?: object | null;
      notes?: string | null;
      status?: 'ACTIVE' | 'PENDING_APPROVAL';
      userId?: string | null;
      createdBy?: string | null;
      referredByMemberId?: string | null;
    },
  ) {
    return db.one<{ id: string }>(
      sql`INSERT INTO gym.members (tenant_id, member_code, home_branch_id, full_name, phone, email, gender, date_of_birth,
                                   source, tags, emergency_contact, notes, status, user_id, created_by,
                                   referred_by_member_id)
          VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16) RETURNING id`,
      [
        tenantId,
        m.memberCode,
        m.homeBranchId,
        m.fullName,
        m.phone,
        m.email ?? null,
        m.gender ?? null,
        m.dateOfBirth ?? null,
        m.source ?? null,
        m.tags ?? [],
        m.emergencyContact ? JSON.stringify(m.emergencyContact) : null,
        m.notes ?? null,
        m.status ?? 'ACTIVE',
        m.userId ?? null,
        m.createdBy ?? null,
        m.referredByMemberId ?? null,
      ],
    );
  },

  async update(db: Db, tenantId: string, id: string, patch: Record<string, unknown>) {
    // Whitelisted column map – never interpolate client keys.
    const COLUMNS: Record<string, string> = {
      fullName: 'full_name',
      phone: 'phone',
      email: 'email',
      gender: 'gender',
      dateOfBirth: 'date_of_birth',
      homeBranchId: 'home_branch_id',
      tags: 'tags',
      emergencyContact: 'emergency_contact',
      notes: 'notes',
    };
    const ps = new Params(tenantId, id);
    const sets: string[] = [];
    for (const [key, value] of Object.entries(patch)) {
      const col = COLUMNS[key];
      if (!col || value === undefined) continue;
      sets.push(`${col} = ${ps.add(key === 'emergencyContact' && value ? JSON.stringify(value) : value)}`);
    }
    if (!sets.length) return 0;
    return db.exec(`UPDATE gym.members SET ${sets.join(', ')} WHERE tenant_id = $1 AND id = $2`, ps.values);
  },

  async setStatus(db: Db, tenantId: string, id: string, status: 'ACTIVE' | 'ARCHIVED') {
    await db.exec(sql`UPDATE gym.members SET status = $3 WHERE tenant_id = $1 AND id = $2`, [tenantId, id, status]);
  },

  async linkUser(db: Db, tenantId: string, id: string, userId: string) {
    await db.exec(sql`UPDATE gym.members SET user_id = $3 WHERE tenant_id = $1 AND id = $2`, [tenantId, id, userId]);
  },

  /** Members by id for notifications. */
  contacts(db: Db, tenantId: string, ids: string[]) {
    return db.many<{ id: string; fullName: string; phone: string; email: string | null }>(
      sql`SELECT id, full_name AS "fullName", phone, email::text AS email FROM gym.members WHERE tenant_id = $1 AND id = ANY($2::uuid[])`,
      [tenantId, ids],
    );
  },

  async insertConsent(
    db: Db,
    tenantId: string,
    memberId: string,
    kind: string,
    version: string,
    granted: boolean,
    source: 'APP' | 'DESK' | 'IMPORT',
  ) {
    await db.exec(
      sql`INSERT INTO gym.consents (tenant_id, member_id, kind, version, granted, source) VALUES ($1, $2, $3, $4, $5, $6)`,
      [tenantId, memberId, kind, version, granted, source],
    );
  },
};
