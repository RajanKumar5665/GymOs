import type {
  CoachingPlan,
  CoachingPlanInput,
  CoachingPayload,
  CoachingFood,
  CoachingMember,
  CoachingTemplate,
  FoodInput,
  Exercise,
  ExerciseInput,
  PlanKind,
  TrainingLog,
  TrainingLogInput,
  TemplateAssignment,
} from '@gymos/shared';
import { sql, type Db } from '../../db/sql';

const fields = sql`p.id, p.kind, p.name, p.starts_on::text AS "startsOn", p.ends_on::text AS "endsOn",
  p.payload AS details, p.personal, (SELECT count(*)::int FROM gym.training_sessions s
     WHERE s.tenant_id = p.tenant_id AND s.plan_id = p.id) AS "usedSessions"`;

export const coachingRepo = {
  eligibleMembers(db: Db, tenant: string, branches: string[] | null, trainerId: string | null, term: string) {
    return db.many<CoachingMember>(
      sql`SELECT id, full_name AS "fullName", phone, member_code AS "memberCode"
      FROM gym.members WHERE tenant_id = $1 AND status <> 'ARCHIVED'
        AND ($2::uuid[] IS NULL OR home_branch_id = ANY($2))
        AND ($3::uuid IS NULL OR coaching_trainer_id = $3)
        AND ($4 = '' OR strpos(lower(full_name), lower($4)) > 0 OR strpos(phone, $4) > 0
          OR strpos(lower(member_code), lower($4)) > 0)
      ORDER BY full_name, id LIMIT 30`,
      [tenant, branches, trainerId, term],
    );
  },
  memberTrainer(db: Db, tenant: string, member: string) {
    return db.one<{ trainerId: string | null }>(
      sql`SELECT coaching_trainer_id AS "trainerId" FROM gym.members WHERE tenant_id = $1 AND id = $2`,
      [tenant, member],
    );
  },
  branchTrainers(db: Db, tenant: string, branch: string) {
    return db.many<{ id: string; identityId: string }>(
      sql`SELECT u.id, u.identity_id AS "identityId"
      FROM gym.users u JOIN gym.roles r ON r.tenant_id = u.tenant_id AND r.id = u.role_id
      WHERE u.tenant_id = $1 AND u.kind = 'STAFF' AND u.status = 'ACTIVE' AND r.key = 'TRAINER'
        AND (u.all_branches OR EXISTS (SELECT FROM gym.user_branches b
          WHERE b.tenant_id = u.tenant_id AND b.user_id = u.id AND b.branch_id = $2))`,
      [tenant, branch],
    );
  },
  setTrainer(db: Db, tenant: string, member: string, trainer: string | null) {
    return db.exec(sql`UPDATE gym.members SET coaching_trainer_id = $3 WHERE tenant_id = $1 AND id = $2`, [
      tenant,
      member,
      trainer,
    ]);
  },
  exercises(db: Db, tenant: string, ids: string[] | null) {
    return db.many<Exercise>(
      sql`SELECT id, name, muscle_group AS "muscleGroup", instructions, video_url AS "videoUrl"
      FROM gym.exercise_library WHERE tenant_id = $1 AND ($2::uuid[] IS NULL OR id = ANY($2))
      ORDER BY name, id LIMIT 300`,
      [tenant, ids],
    );
  },
  addExercise(db: Db, tenant: string, input: ExerciseInput) {
    return db.one<Exercise>(
      sql`INSERT INTO gym.exercise_library (tenant_id, name, muscle_group, instructions, video_url)
      VALUES ($1, $2, $3, $4, $5) RETURNING id, name, muscle_group AS "muscleGroup", instructions, video_url AS "videoUrl"`,
      [tenant, input.name, input.muscleGroup, input.instructions, input.videoUrl ?? null],
    );
  },
  async activeWeek(db: Db, tenant: string, member: string, kind: PlanKind, today: string) {
    await db.one(sql`SELECT id FROM gym.members WHERE tenant_id = $1 AND id = $2 FOR UPDATE`, [tenant, member]);
    return db.maybeOne<{ id: string; goal: string }>(
      sql`SELECT id, payload->>'weeklyGoal' AS goal FROM gym.coaching_plans
      WHERE tenant_id=$1 AND member_id=$2 AND kind=$3 AND archived_at IS NULL
      AND payload->>'weeklyGoal' IS NOT NULL AND $4::date BETWEEN starts_on AND ends_on LIMIT 1`,
      [tenant, member, kind, today],
    );
  },
  plans(db: Db, tenant: string, member: string, kind: PlanKind, today: string | null) {
    return db.many<CoachingPlan>(
      sql`SELECT ${fields} FROM gym.coaching_plans p
      WHERE p.tenant_id = $1 AND p.member_id = $2 AND p.kind = $3 AND p.archived_at IS NULL
        AND ($4::date IS NULL OR p.ends_on >= $4)
      ORDER BY p.starts_on DESC, p.id DESC LIMIT 50`,
      [tenant, member, kind, today],
    );
  },
  create(
    db: Db,
    tenant: string,
    member: string,
    actor: string,
    input: Pick<CoachingPlanInput, 'kind' | 'name' | 'startsOn' | 'endsOn'>,
    details: CoachingPayload,
    personal = false,
  ) {
    return db.one<{ id: string }>(
      sql`INSERT INTO gym.coaching_plans
      (tenant_id, member_id, kind, name, starts_on, ends_on, payload, created_by, personal)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id`,
      [tenant, member, input.kind, input.name, input.startsOn, input.endsOn, JSON.stringify(details), actor, personal],
    );
  },
  lock(db: Db, tenant: string, member: string, kind: PlanKind, id: string) {
    return db.maybeOne<CoachingPlan & { archivedAt: string | null }>(
      sql`SELECT ${fields}, p.archived_at AS "archivedAt"
      FROM gym.coaching_plans p WHERE p.tenant_id = $1 AND p.member_id = $2 AND p.kind = $3 AND p.id = $4
      FOR UPDATE OF p`,
      [tenant, member, kind, id],
    );
  },
  archive(db: Db, tenant: string, id: string) {
    return db.exec(sql`UPDATE gym.coaching_plans SET archived_at = now() WHERE tenant_id = $1 AND id = $2`, [
      tenant,
      id,
    ]);
  },
  sessionCount(db: Db, tenant: string, plan: string) {
    return db.one<{ count: number }>(
      sql`SELECT count(*)::int AS count FROM gym.training_sessions
      WHERE tenant_id = $1 AND plan_id = $2`,
      [tenant, plan],
    );
  },
  log(db: Db, tenant: string, plan: string, actor: string, input: TrainingLogInput) {
    return db.maybeOne<TrainingLog>(
      sql`INSERT INTO gym.training_sessions (tenant_id, plan_id, session_on, notes, recorded_by)
      VALUES ($1, $2, $3, $4, $5) ON CONFLICT (tenant_id, plan_id, session_on) DO NOTHING
      RETURNING id, session_on::text AS date, notes`,
      [tenant, plan, input.date, input.notes, actor],
    );
  },
  templates(db: Db, tenant: string, kind: PlanKind) {
    return db.many<CoachingTemplate>(
      sql`SELECT id, name, payload AS details FROM gym.coaching_templates WHERE tenant_id = $1 AND kind = $2 ORDER BY name LIMIT 200`,
      [tenant, kind],
    );
  },
  template(db: Db, tenant: string, kind: PlanKind, id: string) {
    return db.maybeOne<CoachingTemplate>(
      sql`SELECT id, name, payload AS details FROM gym.coaching_templates WHERE tenant_id = $1 AND kind = $2 AND id = $3`,
      [tenant, kind, id],
    );
  },
  assignTemplate(
    db: Db,
    tenant: string,
    member: string,
    staff: string,
    template: CoachingTemplate,
    input: TemplateAssignment,
  ) {
    return db.maybeOne<{ id: string }>(
      sql`INSERT INTO gym.coaching_plans
      (tenant_id, member_id, kind, name, starts_on, ends_on, payload, created_by, template_id)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
      ON CONFLICT (tenant_id, member_id, template_id, starts_on, ends_on)
        WHERE template_id IS NOT NULL AND archived_at IS NULL DO NOTHING
      RETURNING id`,
      [
        tenant,
        member,
        template.details.kind,
        template.name,
        input.startsOn,
        input.endsOn,
        JSON.stringify(template.details),
        staff,
        template.id,
      ],
    );
  },
  saveTemplate(db: Db, tenant: string, plan: CoachingPlan) {
    return db.one<CoachingTemplate>(
      sql`INSERT INTO gym.coaching_templates (tenant_id, kind, name, payload) VALUES ($1, $2, $3, $4)
      RETURNING id, name, payload AS details`,
      [tenant, plan.kind, plan.name, JSON.stringify(plan.details)],
    );
  },
  deleteTemplate(db: Db, tenant: string, kind: PlanKind, id: string) {
    return db.maybeOne<{ id: string }>(
      sql`DELETE FROM gym.coaching_templates WHERE tenant_id = $1 AND kind = $2 AND id = $3 RETURNING id`,
      [tenant, kind, id],
    );
  },
  foods(db: Db, tenant: string, id: string | null = null) {
    return db
      .many<{ id: string; nutrition: FoodInput }>(
        sql`SELECT id, nutrition FROM gym.coaching_foods
      WHERE tenant_id = $1 AND ($2::uuid IS NULL OR id = $2) ORDER BY name LIMIT 300`,
        [tenant, id],
      )
      .then((rows) => rows.map(({ id, nutrition }) => ({ id, ...nutrition })));
  },
  addFood(db: Db, tenant: string, input: FoodInput) {
    return db.one<Pick<CoachingFood, 'id'>>(
      sql`INSERT INTO gym.coaching_foods (tenant_id, name, nutrition) VALUES ($1, $2, $3) RETURNING id`,
      [tenant, input.name, JSON.stringify(input)],
    );
  },
  journal<T>(db: Db, tenant: string, member: string, kind: PlanKind, date: string) {
    return db
      .many<{ payload: T }>(
        sql`SELECT payload FROM gym.coaching_journal
      WHERE tenant_id = $1 AND member_id = $2 AND kind = $3 AND entry_on = $4 ORDER BY entry_key`,
        [tenant, member, kind, date],
      )
      .then((rows) => rows.map(({ payload }) => payload));
  },
  saveEntry<T>(db: Db, tenant: string, member: string, kind: PlanKind, date: string, key: string, entry: T) {
    return db
      .one<{ payload: T }>(
        sql`INSERT INTO gym.coaching_journal (tenant_id, member_id, kind, entry_on, entry_key, payload)
      VALUES ($1, $2, $3, $4, $5, $6)
      ON CONFLICT (tenant_id, member_id, kind, entry_on, entry_key) DO UPDATE SET payload = excluded.payload
      RETURNING payload`,
        [tenant, member, kind, date, key, JSON.stringify(entry)],
      )
      .then(({ payload }) => payload);
  },
};
