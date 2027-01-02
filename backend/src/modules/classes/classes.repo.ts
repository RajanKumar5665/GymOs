import type { BookingState, ClassAttendance, ClassInput, ClassReservation, ClassSession } from '@gymos/shared';
import { sql, type Db } from '../../db/sql';

export const classesRepo = {
  inScope(db: Db, tenant: string, id: string, branches: string[] | null) {
    return db.maybeOne<{ id: string }>(
      sql`SELECT id FROM gym.class_sessions
      WHERE tenant_id = $1 AND id = $2 AND ($3::uuid[] IS NULL OR branch_id = ANY($3))`,
      [tenant, id, branches],
    );
  },
  roster(db: Db, tenant: string, id: string) {
    return db.many<ClassReservation>(
      sql`SELECT m.id AS "memberId", m.full_name AS "fullName",
      m.member_code AS "memberCode", b.status, b.attendance FROM gym.class_bookings b
      JOIN gym.members m ON m.tenant_id = b.tenant_id AND m.id = b.member_id
      WHERE b.tenant_id = $1 AND b.class_id = $2
      ORDER BY b.status, b.joined_at, b.member_id LIMIT 500`,
      [tenant, id],
    );
  },
  list(db: Db, tenant: string, branches: string[] | null, member: string | null, past = false) {
    return db.many<ClassSession>(
      sql`
      SELECT s.id, s.branch_id AS "branchId", b.name AS "branchName", s.name,
          s.starts_at AS "startsAt", s.ends_at AS "endsAt", s.capacity, s.cancelled_at AS "cancelledAt",
          stats.booked AS "bookedCount", stats.waitlisted AS "waitlistCount", stats.attended AS "attendedCount", stats.mine AS "myBooking"
      FROM gym.class_sessions s JOIN gym.branches b ON b.tenant_id = s.tenant_id AND b.id = s.branch_id
      CROSS JOIN LATERAL (
        SELECT count(*) FILTER (WHERE x.status = 'BOOKED')::int AS booked,
            count(*) FILTER (WHERE x.status = 'WAITLISTED')::int AS waitlisted,
            count(*) FILTER (WHERE x.attendance = 'ATTENDED')::int AS attended,
            max(x.status) FILTER (WHERE x.member_id = $3) AS mine
        FROM gym.class_bookings x WHERE x.tenant_id = s.tenant_id AND x.class_id = s.id
      ) stats
      WHERE s.tenant_id = $1 AND ($2::uuid[] IS NULL OR s.branch_id = ANY($2))
        AND CASE WHEN $4 THEN s.ends_at < now() AND s.ends_at > now() - interval '30 days' ELSE s.ends_at >= now() END
        AND ($3::uuid IS NULL OR s.cancelled_at IS NULL OR stats.mine IS NOT NULL)
      ORDER BY CASE WHEN $4 THEN s.starts_at END DESC, s.starts_at, s.id LIMIT 150
    `,
      [tenant, branches, member, past],
    );
  },
  create(db: Db, tenant: string, input: ClassInput) {
    return db.one<{ id: string }>(
      sql`
      INSERT INTO gym.class_sessions (tenant_id, branch_id, name, starts_at, ends_at, capacity)
      VALUES ($1, $2, $3, $4, $5, $6) RETURNING id
    `,
      [tenant, input.branchId, input.name, input.startsAt, input.endsAt, input.capacity],
    );
  },
  lock(db: Db, tenant: string, id: string) {
    return db.maybeOne<{
      branchId: string;
      capacity: number;
      open: boolean;
      cancelled: boolean;
      markable: boolean;
    }>(
      sql`
      SELECT branch_id AS "branchId", capacity, starts_at > clock_timestamp() AND cancelled_at IS NULL AS open,
          cancelled_at IS NOT NULL AS cancelled,
          cancelled_at IS NULL AND starts_at - interval '30 minutes' <= clock_timestamp() AS markable
      FROM gym.class_sessions WHERE tenant_id = $1 AND id = $2 FOR UPDATE
    `,
      [tenant, id],
    );
  },
  cancel(db: Db, tenant: string, id: string) {
    return db.exec(sql`UPDATE gym.class_sessions SET cancelled_at = now() WHERE tenant_id = $1 AND id = $2`, [
      tenant,
      id,
    ]);
  },
  booked(db: Db, tenant: string, id: string) {
    return db.one<{ count: number }>(
      sql`SELECT count(*)::int AS count FROM gym.class_bookings
      WHERE tenant_id = $1 AND class_id = $2 AND status = 'BOOKED'`,
      [tenant, id],
    );
  },
  booking(db: Db, tenant: string, id: string, member: string) {
    return db.maybeOne<{ status: BookingState; attendance: ClassAttendance | null }>(
      sql`SELECT status, attendance FROM gym.class_bookings
      WHERE tenant_id = $1 AND class_id = $2 AND member_id = $3`,
      [tenant, id, member],
    );
  },
  addBooking(db: Db, tenant: string, id: string, member: string, state: BookingState) {
    return db.one<{ status: BookingState }>(
      sql`INSERT INTO gym.class_bookings
      (tenant_id, class_id, member_id, status) VALUES ($1, $2, $3, $4) RETURNING status`,
      [tenant, id, member, state],
    );
  },
  mark(db: Db, tenant: string, id: string, member: string, attendance: ClassAttendance | null) {
    return db.exec(
      sql`UPDATE gym.class_bookings SET attendance = $4
      WHERE tenant_id = $1 AND class_id = $2 AND member_id = $3 AND status = 'BOOKED'`,
      [tenant, id, member, attendance],
    );
  },
  removeBooking(db: Db, tenant: string, id: string, member: string) {
    return db.maybeOne<{ status: BookingState }>(
      sql`DELETE FROM gym.class_bookings
      WHERE tenant_id = $1 AND class_id = $2 AND member_id = $3 RETURNING status`,
      [tenant, id, member],
    );
  },
  promote(db: Db, tenant: string, id: string) {
    return db.maybeOne<{ memberId: string }>(
      sql`UPDATE gym.class_bookings SET status = 'BOOKED'
      WHERE tenant_id = $1 AND class_id = $2 AND member_id = (
        SELECT x.member_id FROM gym.class_bookings x
        JOIN gym.members m ON m.tenant_id = x.tenant_id AND m.id = x.member_id
        WHERE x.tenant_id = $1 AND x.class_id = $2 AND x.status = 'WAITLISTED' AND m.status = 'ACTIVE'
        ORDER BY x.joined_at, x.member_id LIMIT 1
      ) RETURNING member_id AS "memberId"`,
      [tenant, id],
    );
  },
};
