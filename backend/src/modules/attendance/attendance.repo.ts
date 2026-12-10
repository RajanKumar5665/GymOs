import type { AttendanceRecord, CheckInOutcome, Kiosk } from '@gymos/shared';
import { Params, platformDb, sql, withTenant, type Db } from '../../db/sql';
import type { Cursor } from '../../lib/pagination';

const RECORD_COLS = sql`a.id, a.member_id AS "memberId", m.full_name AS "memberName", m.member_code AS "memberCode",
  a.branch_id AS "branchId", a.checked_in_at AS "checkedInAt", a.checked_out_at AS "checkedOutAt", a.method, a.outcome`;

export const attendanceRepo = {
  insert(
    db: Db,
    tenantId: string,
    a: {
      branchId: string;
      memberId: string;
      method: string;
      outcome: CheckInOutcome;
      membershipId: string | null;
      kioskId: string | null;
      recordedBy: string | null;
    },
  ) {
    return db.one<{ id: string; checkedInAt: string }>(
      sql`INSERT INTO gym.attendance (tenant_id, branch_id, member_id, method, outcome, membership_id, kiosk_id, recorded_by)
          VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id, checked_in_at AS "checkedInAt"`,
      [tenantId, a.branchId, a.memberId, a.method, a.outcome, a.membershipId, a.kioskId, a.recordedBy],
    );
  },

  /** Most recent successful check-in within the cooldown window. */
  recentAllowed(db: Db, tenantId: string, memberId: string, minutes: number) {
    return db.maybeOne<{ id: string; checkedInAt: string }>(
      sql`SELECT id, checked_in_at AS "checkedInAt" FROM gym.attendance
          WHERE tenant_id = $1 AND member_id = $2 AND outcome IN ('ALLOWED','ALLOWED_WITH_WARNING')
            AND checked_out_at IS NULL
            AND checked_in_at > now() - make_interval(mins => $3)
          ORDER BY checked_in_at DESC LIMIT 1`,
      [tenantId, memberId, minutes],
    );
  },

  list(
    db: Db,
    tenantId: string,
    f: {
      memberId?: string;
      branchId?: string;
      from?: string;
      to?: string;
      branchScope: string[] | null;
      cursor: Cursor | null;
      limit: number;
    },
  ) {
    const ps = new Params(tenantId);
    const where = ['a.tenant_id = $1'];
    if (f.memberId) where.push(`a.member_id = ${ps.add(f.memberId)}`);
    if (f.branchId) where.push(`a.branch_id = ${ps.add(f.branchId)}`);
    if (f.branchScope) where.push(`a.branch_id = ANY(${ps.add(f.branchScope)}::uuid[])`);
    if (f.from) where.push(`a.checked_in_at >= ${ps.add(f.from)}::timestamptz`);
    if (f.to) where.push(`a.checked_in_at < ${ps.add(f.to)}::timestamptz`);
    if (f.cursor)
      where.push(
        `(a.checked_in_at, a.id) < (${ps.add(f.cursor.createdAt)}::timestamptz, ${ps.add(f.cursor.id)}::uuid)`,
      );
    return db.many<AttendanceRecord & { createdAt: string }>(
      `SELECT ${RECORD_COLS}, a.checked_in_at AS "createdAt"
       FROM gym.attendance a JOIN gym.members m ON m.tenant_id = a.tenant_id AND m.id = a.member_id
       WHERE ${where.join(' AND ')}
       ORDER BY a.checked_in_at DESC, a.id DESC LIMIT ${ps.add(f.limit + 1)}`,
      ps.values,
    );
  },

  async countBetween(db: Db, tenantId: string, from: string, to: string, branchScope: string[] | null) {
    const r = await db.one<{ n: number }>(
      sql`SELECT count(*)::int AS n FROM gym.attendance
          WHERE tenant_id = $1 AND outcome IN ('ALLOWED','ALLOWED_WITH_WARNING')
            AND checked_in_at >= $2::timestamptz AND checked_in_at < $3::timestamptz
            AND ($4::uuid[] IS NULL OR branch_id = ANY($4::uuid[]))`,
      [tenantId, from, to, branchScope],
    );
    return r.n;
  },

  byDay(db: Db, tenantId: string, from: string, to: string, tz: string) {
    return db.many<{ day: string; count: number }>(
      sql`SELECT to_char((checked_in_at AT TIME ZONE $4)::date, 'YYYY-MM-DD') AS day, count(*)::int AS count
          FROM gym.attendance
          WHERE tenant_id = $1 AND outcome IN ('ALLOWED','ALLOWED_WITH_WARNING')
            AND checked_in_at >= $2::timestamptz AND checked_in_at < $3::timestamptz
          GROUP BY 1 ORDER BY 1`,
      [tenantId, from, to, tz],
    );
  },

  byHour(db: Db, tenantId: string, from: string, to: string, tz: string) {
    return db.many<{ hour: number; count: number }>(
      sql`SELECT extract(hour FROM checked_in_at AT TIME ZONE $4)::int AS hour, count(*)::int AS count
          FROM gym.attendance
          WHERE tenant_id = $1 AND outcome IN ('ALLOWED','ALLOWED_WITH_WARNING')
            AND checked_in_at >= $2::timestamptz AND checked_in_at < $3::timestamptz
          GROUP BY 1 ORDER BY 1`,
      [tenantId, from, to, tz],
    );
  },

  /** Distinct local dates a member checked in, newest first (for streaks). */
  memberDays(db: Db, tenantId: string, memberId: string, tz: string, sinceDays: number) {
    return db.many<{ day: string }>(
      sql`SELECT DISTINCT to_char((checked_in_at AT TIME ZONE $3)::date, 'YYYY-MM-DD') AS day
          FROM gym.attendance
          WHERE tenant_id = $1 AND member_id = $2 AND outcome IN ('ALLOWED','ALLOWED_WITH_WARNING')
            AND checked_in_at > now() - make_interval(days => $4)
          ORDER BY day DESC`,
      [tenantId, memberId, tz, sinceDays],
    );
  },

  // ── kiosks ──
  listKiosks(db: Db, tenantId: string) {
    return db.many<Kiosk>(
      sql`SELECT id, name, branch_id AS "branchId",
                 CASE WHEN token_hash IS NULL AND pairing_expires_at > now() THEN pairing_code END AS "pairingCode",
                 (token_hash IS NOT NULL) AS paired, last_seen_at AS "lastSeenAt"
          FROM gym.kiosk_devices WHERE tenant_id = $1 AND revoked_at IS NULL ORDER BY created_at`,
      [tenantId],
    );
  },
  async countKiosks(db: Db, tenantId: string) {
    return (
      await db.one<{ n: number }>(
        sql`SELECT count(*)::int AS n FROM gym.kiosk_devices WHERE tenant_id = $1 AND revoked_at IS NULL`,
        [tenantId],
      )
    ).n;
  },
  insertKiosk(db: Db, tenantId: string, k: { branchId: string; name: string; pairingCode: string }) {
    return db.one<Kiosk>(
      sql`INSERT INTO gym.kiosk_devices (tenant_id, branch_id, name, pairing_code, pairing_expires_at)
          VALUES ($1, $2, $3, $4, now() + interval '15 minutes')
          RETURNING id, name, branch_id AS "branchId", pairing_code AS "pairingCode", false AS paired, last_seen_at AS "lastSeenAt"`,
      [tenantId, k.branchId, k.name, k.pairingCode],
    );
  },
  async newPairingCode(db: Db, tenantId: string, id: string, code: string) {
    return db.exec(
      sql`UPDATE gym.kiosk_devices SET pairing_code = $3, pairing_expires_at = now() + interval '15 minutes', token_hash = NULL
          WHERE tenant_id = $1 AND id = $2 AND revoked_at IS NULL`,
      [tenantId, id, code],
    );
  },
  findKioskByPairingCode(code: string, tenantId?: string) {
    if (tenantId)
      return withTenant(tenantId, (db) =>
        db.maybeOne<{ kioskId: string; tenantId: string }>(
          sql`
      SELECT id AS "kioskId", tenant_id AS "tenantId" FROM gym.kiosk_devices
      WHERE tenant_id = $1 AND pairing_code = $2 AND pairing_expires_at > now() AND revoked_at IS NULL`,
          [tenantId, code],
        ),
      );
    return platformDb().maybeOne<{ kioskId: string; tenantId: string }>(
      sql`SELECT kiosk_id AS "kioskId", tenant_id AS "tenantId" FROM platform.find_kiosk_by_pairing_code($1)`,
      [code],
    );
  },
  completePairing(db: Db, tenantId: string, id: string, code: string, tokenHash: string) {
    return db.maybeOne<{ branchId: string; name: string }>(
      sql`UPDATE gym.kiosk_devices SET token_hash = $4, pairing_code = NULL, pairing_expires_at = NULL, last_seen_at = now()
          WHERE tenant_id = $1 AND id = $2 AND pairing_code = $3 AND pairing_expires_at > now() AND revoked_at IS NULL
          RETURNING branch_id AS "branchId", name`,
      [tenantId, id, code, tokenHash],
    );
  },
  async revokeKiosk(db: Db, tenantId: string, id: string) {
    return db.exec(
      sql`UPDATE gym.kiosk_devices SET revoked_at = now(), token_hash = NULL WHERE tenant_id = $1 AND id = $2`,
      [tenantId, id],
    );
  },
  async touchKiosk(db: Db, tenantId: string, id: string) {
    await db.exec(sql`UPDATE gym.kiosk_devices SET last_seen_at = now() WHERE tenant_id = $1 AND id = $2`, [
      tenantId,
      id,
    ]);
  },
};
