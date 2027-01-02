import type { Challenge, ChallengeInput, ChallengeRank } from '@gymos/shared';
import { sql, type Db } from '../../db/sql';

const COLS = sql`id, name, starts_on::text AS "startsOn", ends_on::text AS "endsOn", target_visits AS "targetVisits"`;

export const challengesRepo = {
  list(db: Db, tenant: string, runningOn: string | null) {
    return db.many<Challenge>(
      sql`SELECT ${COLS} FROM gym.challenges WHERE tenant_id = $1 AND archived_at IS NULL
        AND ($2::date IS NULL OR $2 BETWEEN starts_on AND ends_on)
      ORDER BY starts_on DESC, id DESC LIMIT 50`,
      [tenant, runningOn],
    );
  },
  get(db: Db, tenant: string, id: string) {
    return db.maybeOne<Challenge>(
      sql`SELECT ${COLS} FROM gym.challenges WHERE tenant_id = $1 AND id = $2 AND archived_at IS NULL`,
      [tenant, id],
    );
  },
  insert(db: Db, tenant: string, input: ChallengeInput) {
    return db.one<Challenge>(
      sql`INSERT INTO gym.challenges (tenant_id, name, starts_on, ends_on, target_visits)
      VALUES ($1, $2, $3, $4, $5) RETURNING ${COLS}`,
      [tenant, input.name, input.startsOn, input.endsOn, input.targetVisits],
    );
  },
  archive(db: Db, tenant: string, id: string) {
    return db.exec(
      sql`UPDATE gym.challenges SET archived_at = now() WHERE tenant_id = $1 AND id = $2 AND archived_at IS NULL`,
      [tenant, id],
    );
  },
  /** Days visited in the period. Equal days share a rank. Always includes `member` when given. */
  ranks(db: Db, tenant: string, c: Challenge, timezone: string, limit: number, member: string | null) {
    return db.many<ChallengeRank>(
      sql`WITH days AS (
        SELECT a.member_id, count(DISTINCT (a.checked_in_at AT TIME ZONE $4)::date)::int AS visits
        FROM gym.attendance a
        WHERE a.tenant_id = $1 AND a.outcome IN ('ALLOWED', 'ALLOWED_WITH_WARNING')
          AND a.checked_in_at >= ($2::date)::timestamp AT TIME ZONE $4
          AND a.checked_in_at < ($3::date + 1)::timestamp AT TIME ZONE $4
        GROUP BY a.member_id
      ), ranked AS (
        SELECT m.id, m.full_name, d.visits, rank() OVER (ORDER BY d.visits DESC)::int AS rank,
          row_number() OVER (ORDER BY d.visits DESC, m.full_name, m.id) AS position
        FROM days d JOIN gym.members m ON m.tenant_id = $1 AND m.id = d.member_id AND m.status = 'ACTIVE'
      )
      SELECT id AS "memberId", full_name AS name, visits, rank FROM ranked
      WHERE position <= $5 OR id = $6 ORDER BY position`,
      [tenant, c.startsOn, c.endsOn, timezone, limit, member],
    );
  },
};
