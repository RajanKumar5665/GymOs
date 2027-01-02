import type { TrainingBooking, TrainingBookingInput } from '@gymos/shared';
import { sql, type Db } from '../../db/sql';

type Row = Omit<TrainingBooking, 'trainerName'> & { identityId: string };
const SELECT = sql`SELECT b.id, b.plan_id AS "planId", p.name AS "planName", b.member_id AS "memberId",
    m.full_name AS "memberName", b.trainer_id AS "trainerId", u.identity_id AS "identityId",
    b.starts_at AS "startsAt", b.ends_at AS "endsAt", b.status, b.commission_paise AS "commissionPaise"
  FROM gym.training_bookings b
  JOIN gym.coaching_plans p ON p.tenant_id = b.tenant_id AND p.id = b.plan_id
  JOIN gym.members m ON m.tenant_id = b.tenant_id AND m.id = b.member_id
  JOIN gym.users u ON u.tenant_id = b.tenant_id AND u.id = b.trainer_id`;

export const trainingRepo = {
  list(
    db: Db,
    tenant: string,
    f: { from: string; to: string; timezone: string; branches: string[] | null; trainerId: string | null },
  ) {
    return db.many<Row>(
      sql`${SELECT} WHERE b.tenant_id = $1
        AND b.starts_at >= ($2::date)::timestamp AT TIME ZONE $4
        AND b.starts_at < ($3::date + 1)::timestamp AT TIME ZONE $4
        AND ($5::uuid[] IS NULL OR m.home_branch_id = ANY($5)) AND ($6::uuid IS NULL OR b.trainer_id = $6)
      ORDER BY b.starts_at, b.id LIMIT 1000`,
      [tenant, f.from, f.to, f.timezone, f.branches, f.trainerId],
    );
  },
  upcomingForMember(db: Db, tenant: string, member: string) {
    return db.many<Row>(
      sql`${SELECT} WHERE b.tenant_id = $1 AND b.member_id = $2 AND b.status = 'BOOKED' AND b.ends_at >= now()
      ORDER BY b.starts_at, b.id LIMIT 50`,
      [tenant, member],
    );
  },
  earnings(
    db: Db,
    tenant: string,
    f: { from: string; to: string; timezone: string; branches: string[] | null; trainerId: string | null },
  ) {
    return db.many<{
      trainerId: string;
      identityId: string;
      sessionPaise: number;
      completed: number;
      earnedPaise: number;
    }>(
      sql`SELECT u.id AS "trainerId", u.identity_id AS "identityId", COALESCE(max(r.session_paise), 0)::bigint AS "sessionPaise",
          count(m.id)::int AS completed, COALESCE(sum(b.commission_paise) FILTER (WHERE m.id IS NOT NULL), 0)::bigint AS "earnedPaise"
        FROM gym.users u
        JOIN gym.roles o ON o.tenant_id = u.tenant_id AND o.id = u.role_id
        LEFT JOIN gym.trainer_rates r ON r.tenant_id = u.tenant_id AND r.trainer_id = u.id
        LEFT JOIN gym.training_bookings b ON b.tenant_id = u.tenant_id AND b.trainer_id = u.id AND b.status = 'COMPLETED'
          AND b.starts_at >= ($2::date)::timestamp AT TIME ZONE $4
          AND b.starts_at < ($3::date + 1)::timestamp AT TIME ZONE $4
        LEFT JOIN gym.members m ON m.tenant_id = b.tenant_id AND m.id = b.member_id
          AND ($5::uuid[] IS NULL OR m.home_branch_id = ANY($5))
        WHERE u.tenant_id = $1 AND u.kind = 'STAFF' AND ($6::uuid IS NULL OR u.id = $6)
          AND (b.id IS NOT NULL OR (o.key = 'TRAINER' AND u.status = 'ACTIVE'))
        GROUP BY u.id`,
      [tenant, f.from, f.to, f.timezone, f.branches, f.trainerId],
    );
  },
  /** Serialises bookings for one trainer and one member, always in the same order. */
  async lockPeople(db: Db, tenant: string, trainer: string, member: string) {
    await db.exec(sql`SELECT id FROM gym.users WHERE tenant_id = $1 AND id = $2 FOR UPDATE`, [tenant, trainer]);
    await db.exec(sql`SELECT id FROM gym.members WHERE tenant_id = $1 AND id = $2 FOR UPDATE`, [tenant, member]);
  },
  clash(db: Db, tenant: string, input: TrainingBookingInput, endsAt: string) {
    return db.maybeOne<{ trainerBusy: boolean }>(
      sql`SELECT trainer_id = $2 AS "trainerBusy" FROM gym.training_bookings
      WHERE tenant_id = $1 AND (trainer_id = $2 OR member_id = $3) AND status = 'BOOKED'
        AND starts_at < $5 AND ends_at > $4
      ORDER BY trainer_id = $2 DESC LIMIT 1`,
      [tenant, input.trainerId, input.memberId, input.startsAt, endsAt],
    );
  },
  openCount(db: Db, tenant: string, plan: string) {
    return db.one<{ count: number }>(
      sql`SELECT count(*)::int AS count FROM gym.training_bookings
      WHERE tenant_id = $1 AND plan_id = $2 AND status = 'BOOKED'`,
      [tenant, plan],
    );
  },
  insert(db: Db, tenant: string, input: TrainingBookingInput, endsAt: string, actor: string) {
    return db.one<{ id: string }>(
      sql`INSERT INTO gym.training_bookings (tenant_id, plan_id, member_id, trainer_id, starts_at, ends_at, created_by)
      VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
      [tenant, input.planId, input.memberId, input.trainerId, input.startsAt, endsAt, actor],
    );
  },
  lock(db: Db, tenant: string, id: string) {
    return db.maybeOne<{
      planId: string;
      memberId: string;
      trainerId: string;
      status: TrainingBooking['status'];
      startsAt: string;
      started: boolean;
    }>(
      sql`SELECT plan_id AS "planId", member_id AS "memberId", trainer_id AS "trainerId", status,
        starts_at AS "startsAt", starts_at <= clock_timestamp() AS started
      FROM gym.training_bookings WHERE tenant_id = $1 AND id = $2 FOR UPDATE`,
      [tenant, id],
    );
  },
  async rate(db: Db, tenant: string, trainer: string) {
    const row = await db.maybeOne<{ paise: number }>(
      sql`SELECT session_paise AS paise FROM gym.trainer_rates WHERE tenant_id = $1 AND trainer_id = $2`,
      [tenant, trainer],
    );
    return row?.paise ?? 0;
  },
  isTrainer(db: Db, tenant: string, id: string) {
    return db.maybeOne<{ id: string }>(
      sql`SELECT u.id FROM gym.users u JOIN gym.roles r ON r.tenant_id = u.tenant_id AND r.id = u.role_id
      WHERE u.tenant_id = $1 AND u.id = $2 AND u.kind = 'STAFF' AND r.key = 'TRAINER'`,
      [tenant, id],
    );
  },
  setRate(db: Db, tenant: string, trainer: string, paise: number) {
    return db.exec(
      sql`INSERT INTO gym.trainer_rates (tenant_id, trainer_id, session_paise) VALUES ($1, $2, $3)
      ON CONFLICT (tenant_id, trainer_id) DO UPDATE SET session_paise = EXCLUDED.session_paise`,
      [tenant, trainer, paise],
    );
  },
  close(db: Db, tenant: string, id: string, status: string, commissionPaise: number) {
    return db.exec(
      sql`UPDATE gym.training_bookings SET status = $3, commission_paise = $4 WHERE tenant_id = $1 AND id = $2`,
      [tenant, id, status, commissionPaise],
    );
  },
};
