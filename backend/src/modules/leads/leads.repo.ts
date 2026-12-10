import type { Lead, LeadActivity } from '@gymos/shared';
import { Params, sql, type Db } from '../../db/sql';
import { displayIdentities } from '../../db/identity-display.repo';
import type { Cursor } from '../../lib/pagination';

const COLS = sql`l.id, l.full_name AS "fullName", l.phone, l.email::text AS email, l.source, l.interest, l.status,
  l.lost_reason AS "lostReason", l.next_follow_up_at AS "nextFollowUpAt", l.assigned_to AS "assignedTo",
  l.converted_member_id AS "convertedMemberId", l.branch_id AS "branchId", l.created_at AS "createdAt"`;

export const leadsRepo = {
  list(
    db: Db,
    tenantId: string,
    f: {
      status?: string;
      q?: string;
      dueOnly?: boolean;
      branchScope: string[] | null;
      cursor: Cursor | null;
      limit: number;
    },
  ) {
    const ps = new Params(tenantId);
    const where = ['l.tenant_id = $1'];
    if (f.status) where.push(`l.status = ${ps.add(f.status)}`);
    if (f.q) {
      const like = ps.add(`%${f.q.replace(/[%_\\]/g, '\\$&')}%`);
      where.push(`(l.full_name ILIKE ${like} OR l.phone ILIKE ${like})`);
    }
    if (f.dueOnly) where.push(`l.status IN ('NEW','CONTACTED','TRIAL') AND l.next_follow_up_at <= now()`);
    if (f.branchScope) where.push(`l.branch_id = ANY(${ps.add(f.branchScope)}::uuid[])`);
    if (f.cursor)
      where.push(`(l.created_at, l.id) < (${ps.add(f.cursor.createdAt)}::timestamptz, ${ps.add(f.cursor.id)}::uuid)`);
    return db.many<Lead & { createdAt: string }>(
      `SELECT ${COLS} FROM gym.leads l WHERE ${where.join(' AND ')}
       ORDER BY l.created_at DESC, l.id DESC LIMIT ${ps.add(f.limit + 1)}`,
      ps.values,
    );
  },

  get(db: Db, tenantId: string, id: string) {
    return db.maybeOne<Lead & { branchId: string }>(
      sql`SELECT ${COLS} FROM gym.leads l WHERE l.tenant_id = $1 AND l.id = $2`,
      [tenantId, id],
    );
  },

  lock(db: Db, tenantId: string, id: string) {
    return db.maybeOne<Lead & { branchId: string }>(
      sql`SELECT ${COLS} FROM gym.leads l WHERE l.tenant_id = $1 AND l.id = $2 FOR UPDATE`,
      [tenantId, id],
    );
  },

  insert(
    db: Db,
    tenantId: string,
    l: {
      branchId: string;
      fullName: string;
      phone: string;
      email?: string;
      source: string;
      interest?: string;
      nextFollowUpAt?: string;
      createdBy: string;
    },
  ) {
    return db.one<{ id: string }>(
      sql`INSERT INTO gym.leads (tenant_id, branch_id, full_name, phone, email, source, interest, next_follow_up_at, assigned_to, created_by)
          VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $9) RETURNING id`,
      [
        tenantId,
        l.branchId,
        l.fullName,
        l.phone,
        l.email ?? null,
        l.source,
        l.interest ?? null,
        l.nextFollowUpAt ?? null,
        l.createdBy,
      ],
    );
  },

  async update(
    db: Db,
    tenantId: string,
    id: string,
    patch: {
      status?: string;
      lostReason?: string | null;
      interest?: string;
      nextFollowUpAt?: string | null;
      assignedTo?: string | null;
    },
  ) {
    const COLUMNS: Record<string, string> = {
      status: 'status',
      lostReason: 'lost_reason',
      interest: 'interest',
      nextFollowUpAt: 'next_follow_up_at',
      assignedTo: 'assigned_to',
    };
    const ps = new Params(tenantId, id);
    const sets: string[] = [];
    for (const [k, v] of Object.entries(patch)) {
      if (v === undefined || !COLUMNS[k]) continue;
      sets.push(`${COLUMNS[k]} = ${ps.add(v)}`);
    }
    if (sets.length)
      await db.exec(`UPDATE gym.leads SET ${sets.join(', ')} WHERE tenant_id = $1 AND id = $2`, ps.values);
  },

  async markWon(db: Db, tenantId: string, id: string, memberId: string) {
    await db.exec(
      sql`UPDATE gym.leads SET status = 'WON', converted_member_id = $3, next_follow_up_at = NULL WHERE tenant_id = $1 AND id = $2`,
      [tenantId, id, memberId],
    );
  },

  async addActivity(
    db: Db,
    tenantId: string,
    a: { leadId: string; type: string; body: string | null; createdBy: string | null },
  ) {
    await db.exec(
      sql`INSERT INTO gym.lead_activities (tenant_id, lead_id, type, body, created_by) VALUES ($1, $2, $3, $4, $5)`,
      [tenantId, a.leadId, a.type, a.body, a.createdBy],
    );
  },

  async activities(db: Db, tenantId: string, leadId: string): Promise<LeadActivity[]> {
    const rows = await db.many<Omit<LeadActivity, 'createdByName'> & { identityId: string | null }>(
      sql`SELECT a.id, a.type, a.body, u.identity_id AS "identityId", a.created_at AS "createdAt"
          FROM gym.lead_activities a
          LEFT JOIN gym.users u ON u.tenant_id = a.tenant_id AND u.id = a.created_by
          WHERE a.tenant_id = $1 AND a.lead_id = $2 ORDER BY a.created_at DESC`,
      [tenantId, leadId],
    );
    const people = await displayIdentities(
      db,
      rows.map((row) => row.identityId),
    );
    return rows.map(({ identityId, ...row }) => ({
      ...row,
      createdByName: identityId ? (people.get(identityId)?.fullName ?? null) : null,
    }));
  },

  stats(db: Db, tenantId: string, branchScope: string[] | null) {
    return db.one<{ newLeads: number; followUpsDue: number }>(
      sql`SELECT count(*) FILTER (WHERE status = 'NEW')::int AS "newLeads",
                 count(*) FILTER (WHERE status IN ('NEW','CONTACTED','TRIAL') AND next_follow_up_at <= now())::int AS "followUpsDue"
          FROM gym.leads WHERE tenant_id = $1 AND ($2::uuid[] IS NULL OR branch_id = ANY($2::uuid[]))`,
      [tenantId, branchScope],
    );
  },

  funnel(db: Db, tenantId: string, from: string, to: string) {
    return db.many<{ source: string; total: number; won: number; lost: number }>(
      sql`SELECT source, count(*)::int AS total, count(*) FILTER (WHERE status = 'WON')::int AS won,
                 count(*) FILTER (WHERE status = 'LOST')::int AS lost
          FROM gym.leads WHERE tenant_id = $1 AND created_at >= $2::timestamptz AND created_at < $3::timestamptz
          GROUP BY source ORDER BY total DESC`,
      [tenantId, from, to],
    );
  },
};
