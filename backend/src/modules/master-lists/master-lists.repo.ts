import { sql, type Db } from '../../db/sql';

export interface MasterValueInput {
  labels: { en: string; hi?: string };
  sortOrder: number;
  active: boolean;
  metadata: Record<string, unknown>;
}

const VALUE_COLS = sql`code, labels, sort_order AS "sortOrder", is_active AS active, metadata`;

export const masterListsRepo = {
  lists: (db: Db) =>
    db.many<{ code: string; name: string; nameHi: string | null; engineBacked: boolean }>(sql`
    SELECT code, name_en AS name, name_hi AS "nameHi", engine_backed AS "engineBacked" FROM platform.master_lists ORDER BY code`),
  definition: (db: Db, list: string) =>
    db.maybeOne<{ engineBacked: boolean }>(
      sql`
    SELECT engine_backed AS "engineBacked" FROM platform.master_lists WHERE code = $1`,
      [list],
    ),
  isEngineCode: async (db: Db, list: string, code: string) =>
    !!(await db.maybeOne(
      sql`
    SELECT 1 FROM platform.master_engine_codes WHERE list_code = $1 AND code = $2`,
      [list, code],
    )),
  templates: (db: Db, list: string) =>
    db.many<MasterValueInput & { code: string }>(
      sql`SELECT ${VALUE_COLS} FROM platform.master_templates WHERE list_code = $1 ORDER BY sort_order, code`,
      [list],
    ),
  values: (db: Db, tenantId: string, list: string) =>
    db.many<MasterValueInput & { code: string }>(
      sql`SELECT ${VALUE_COLS} FROM gym.master_values WHERE tenant_id = $1 AND list_code = $2 ORDER BY sort_order, code`,
      [tenantId, list],
    ),
  saveTemplate: (db: Db, list: string, code: string, value: MasterValueInput) =>
    db.one<MasterValueInput & { code: string }>(
      sql`
    INSERT INTO platform.master_templates (list_code, code, labels, sort_order, is_active, metadata)
    VALUES ($1, $2, $3, $4, $5, $6)
    ON CONFLICT (list_code, code) DO UPDATE SET labels = EXCLUDED.labels, sort_order = EXCLUDED.sort_order,
      is_active = EXCLUDED.is_active, metadata = EXCLUDED.metadata
    RETURNING ${VALUE_COLS}`,
      [list, code, value.labels, value.sortOrder, value.active, value.metadata],
    ),
  saveValue: (db: Db, tenantId: string, list: string, code: string, value: MasterValueInput) =>
    db.one<MasterValueInput & { code: string }>(
      sql`
    INSERT INTO gym.master_values (tenant_id, list_code, code, labels, sort_order, is_active, metadata)
    VALUES ($1, $2, $3, $4, $5, $6, $7)
    ON CONFLICT (tenant_id, list_code, code) DO UPDATE SET labels = EXCLUDED.labels, sort_order = EXCLUDED.sort_order,
      is_active = EXCLUDED.is_active, metadata = EXCLUDED.metadata
    RETURNING ${VALUE_COLS}`,
      [tenantId, list, code, value.labels, value.sortOrder, value.active, value.metadata],
    ),
  async sync(db: Db, tenantId: string) {
    if (db.control) {
      const snapshot = await db.control.one<{ entries: string }>(sql`
        SELECT COALESCE(jsonb_agg(jsonb_build_object('list_code', list_code, 'code', code, 'labels', labels,
          'sort_order', sort_order, 'is_active', is_active, 'metadata', metadata)), '[]')::text AS entries
        FROM platform.master_templates WHERE is_active`);
      return db.exec(
        sql`INSERT INTO gym.master_values (tenant_id, list_code, code, labels, sort_order, is_active, metadata)
        SELECT $1, list_code, code, labels, sort_order, is_active, metadata
        FROM jsonb_to_recordset($2::jsonb) AS t(list_code text, code text, labels jsonb, sort_order int, is_active boolean, metadata jsonb)
        ON CONFLICT (tenant_id, list_code, code) DO NOTHING`,
        [tenantId, snapshot.entries],
      );
    }
    return db.exec(
      sql`
    INSERT INTO gym.master_values (tenant_id, list_code, code, labels, sort_order, is_active, metadata)
    SELECT $1, list_code, code, labels, sort_order, is_active, metadata
    FROM platform.master_templates WHERE is_active
    ON CONFLICT (tenant_id, list_code, code) DO NOTHING`,
      [tenantId],
    );
  },
  reorder: (db: Db, tenantId: string, list: string, codes: string[]) =>
    db.exec(
      sql`
    UPDATE gym.master_values AS v SET sort_order = position.ordinality * 10
    FROM unnest($3::text[]) WITH ORDINALITY AS position(code, ordinality)
    WHERE v.tenant_id = $1 AND v.list_code = $2 AND v.code = position.code`,
      [tenantId, list, codes],
    ),
  usage: (db: Db, tenantId: string, list: string, code: string) =>
    db.one<{ members: number }>(
      sql`
    SELECT count(*)::int AS members FROM gym.members WHERE tenant_id = $1
      AND (($2 = 'MEMBER_SOURCE' AND source = $3) OR ($2 = 'MEMBER_TAG' AND $3 = ANY(tags)))`,
      [tenantId, list, code],
    ),
};
