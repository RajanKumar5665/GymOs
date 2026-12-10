import type { FeedbackInput, MemberFeedback, FeedbackSummary } from '@gymos/shared';
import { sql, type Db } from '../../db/sql';

const scope = sql`f.tenant_id = $1 AND ($2::uuid[] IS NULL OR m.home_branch_id = ANY($2))`;

export const feedbackRepo = {
  mine(db: Db, tenant: string, member: string) {
    return db.maybeOne<MemberFeedback>(
      sql`SELECT score, comment, updated_at AS "updatedAt"
      FROM gym.member_feedback WHERE tenant_id = $1 AND member_id = $2`,
      [tenant, member],
    );
  },
  save(db: Db, tenant: string, member: string, input: FeedbackInput) {
    return db.one<MemberFeedback>(
      sql`INSERT INTO gym.member_feedback (tenant_id, member_id, score, comment)
      VALUES ($1, $2, $3, $4) ON CONFLICT (tenant_id, member_id) DO UPDATE
      SET score = EXCLUDED.score, comment = EXCLUDED.comment, updated_at = now()
      RETURNING score, comment, updated_at AS "updatedAt"`,
      [tenant, member, input.score, input.comment],
    );
  },
  latest(db: Db, tenant: string, branches: string[] | null) {
    return db.many<MemberFeedback>(
      sql`SELECT f.score, f.comment, f.updated_at AS "updatedAt"
      FROM gym.member_feedback f JOIN gym.members m ON m.tenant_id = f.tenant_id AND m.id = f.member_id
      WHERE ${scope} ORDER BY f.updated_at DESC, f.member_id LIMIT 100`,
      [tenant, branches],
    );
  },
  totals(db: Db, tenant: string, branches: string[] | null) {
    return db.one<Omit<FeedbackSummary, 'responses' | 'nps'>>(
      sql`SELECT count(*)::int AS total,
      count(*) FILTER (WHERE f.score >= 9)::int AS promoters,
      count(*) FILTER (WHERE f.score IN (7, 8))::int AS passives,
      count(*) FILTER (WHERE f.score <= 6)::int AS detractors
      FROM gym.member_feedback f JOIN gym.members m ON m.tenant_id = f.tenant_id AND m.id = f.member_id
      WHERE ${scope}`,
      [tenant, branches],
    );
  },
};
