import type pg from 'pg';

// Parents precede children. Catalog validation makes a new gym table fail closed until covered.
const tables = [
  'settings',
  'branches',
  'roles',
  'role_permissions',
  'users',
  'user_branches',
  'master_values',
  'members',
  'class_sessions',
  'class_bookings',
  'expenses',
  'member_feedback',
  'exercise_library',
  'coaching_plans',
  'coaching_templates',
  'coaching_foods',
  'coaching_journal',
  'training_sessions',
  'trainer_rates',
  'training_bookings',
  'challenges',
  'membership_plans',
  'invoice_sequences',
  'invoices',
  'invoice_lines',
  'invoice_whatsapp_preferences',
  'invoice_whatsapp_deliveries',
  'online_checkouts',
  'products',
  'product_stock',
  'stock_movements',
  'pos_checkouts',
  'payments',
  'memberships',
  'campaign_preferences',
  'campaigns',
  'campaign_recipients',
  'membership_coupons',
  'coupon_redemptions',
  'referral_rewards',
  'membership_freezes',
  'kiosk_devices',
  'attendance',
  'leads',
  'lead_activities',
  'body_measurements',
  'consents',
  'automation_rules',
  'message_log',
  'residency_outbox',
] as const;

interface TableShape {
  name: string;
  fields: string[];
  keys: string[];
  money: string[];
}
export interface TenantSeed {
  id: string;
  slug: string;
  gymCode: string;
  name: string;
  ownerName: string;
  ownerEmail: string;
}
export interface StoreMarker {
  id: string;
  tenantId: string | null;
  manualCopy: boolean;
}

export const residencyCopyRepo = {
  async migrationManifest(client: pg.Client) {
    return (
      await client.query<{ version: string; checksum: string }>(
        'SELECT version, checksum FROM public.schema_migrations ORDER BY version',
      )
    ).rows;
  },
  async shapes(client: pg.Client): Promise<TableShape[]> {
    const { rows } = await client.query<TableShape>(`
      SELECT c.relname AS name,
        array_agg(a.attname::text ORDER BY a.attnum) FILTER (WHERE a.attgenerated = '' AND a.attidentity = '') AS fields,
        array_agg(a.attname::text ORDER BY a.attnum) FILTER (WHERE a.attnum = ANY(p.conkey)) AS keys,
        COALESCE(array_agg(a.attname::text ORDER BY a.attnum) FILTER (WHERE right(a.attname::text, 6) = '_paise'), '{}') AS money
      FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
      LEFT JOIN pg_constraint p ON p.conrelid = c.oid AND p.contype = 'p'
      WHERE n.nspname = 'gym' AND c.relkind IN ('r','p')
      GROUP BY c.oid, c.relname ORDER BY c.relname`);
    if (rows.length !== tables.length) throw new Error('Unrecognized tenant table inventory');
    return tables.map((name) => {
      const item = rows.find((row) => row.name === name);
      if (!item?.keys?.length || !item.fields.includes('tenant_id')) throw new Error('Unrecognized tenant table shape');
      return item;
    });
  },
  async inspect(client: pg.Client) {
    const { rows } = await client.query<{
      user: string;
      owner: boolean;
      bypass: boolean;
      unsafe: boolean;
      writable: boolean;
      version: number;
      marked: boolean;
    }>(`SELECT current_user AS "user",
      pg_has_role(d.datdba, 'MEMBER') AS owner, r.rolbypassrls AS bypass,
      (r.rolsuper OR r.rolcreatedb OR r.rolcreaterole) AS unsafe,
      (has_database_privilege(d.oid, 'CREATE') OR EXISTS (
        SELECT FROM pg_namespace n WHERE n.nspname IN ('public','platform','gym') AND has_schema_privilege(n.oid,'CREATE')
      )) AS writable,
      current_setting('server_version_num')::int AS version,
      to_regclass('platform.residency_store') IS NOT NULL AS marked
      FROM pg_database d CROSS JOIN pg_roles r WHERE d.datname = current_database() AND r.rolname = current_user`);
    return rows[0]!;
  },
  async marker(client: pg.Client, locked = false): Promise<StoreMarker> {
    const base = `SELECT store_id AS id, dedicated_tenant_id AS "tenantId",
        COALESCE((to_jsonb(s)->>'manual_copy_enabled')::boolean, false) AS "manualCopy"
        FROM platform.residency_store s WHERE singleton`;
    const { rows } = await client.query<StoreMarker>(locked ? base + ' FOR UPDATE' : base);
    if (!rows[0]) throw new Error('Database identity is missing');
    return rows[0];
  },
  async bind(client: pg.Client, tenantId: string) {
    await client.query('UPDATE platform.residency_store SET dedicated_tenant_id = $1 WHERE singleton', [tenantId]);
  },
  async readSettings(client: pg.Client) {
    await client.query("SET LOCAL TIME ZONE 'UTC'");
    await client.query("SET LOCAL DateStyle TO 'ISO, YMD'");
  },
  async copySettings(client: pg.Client) {
    await this.readSettings(client);
    await client.query("SET LOCAL app.residency_copy = 'true'");
    await client.query('SET CONSTRAINTS ALL DEFERRED');
  },
  scope(client: pg.Client, tenantId: string) {
    return client.query("SELECT set_config('app.tenant_id', $1, true)", [tenantId]);
  },
  lockManualStore(client: pg.Client, id: string) {
    return client.query('SELECT pg_advisory_xact_lock(hashtextextended($1::text, 34172))', [id]);
  },
  preparedAction(
    client: pg.Client,
    tenantId: string,
    action: 'seed' | 'clear-master-values' | 'insert-members',
    data: string | null = null,
  ) {
    return client.query('SELECT platform.copy_manually_prepared_gym($1, $2, $3)', [tenantId, action, data]);
  },
  async hasOtherTenants(client: pg.Client, tenantId: string, shapes: TableShape[]) {
    for (const shape of shapes) {
      const { rows } = await client.query(
        `SELECT FROM gym.${client.escapeIdentifier(shape.name)} WHERE tenant_id <> $1 LIMIT 1`,
        [tenantId],
      );
      if (rows.length) return true;
    }
    return false;
  },
  seedTenant(client: pg.Client, t: TenantSeed) {
    return client.query(
      `INSERT INTO platform.tenants (id, slug, gym_code, name, owner_name, owner_email, status)
      VALUES ($1,$2,$3,$4,$5,$6,'ACTIVE') ON CONFLICT (id) DO NOTHING`,
      [t.id, t.slug, t.gymCode, t.name, t.ownerName, t.ownerEmail],
    );
  },
  clear(client: pg.Client, tenantId: string, shape: TableShape) {
    return client.query(`DELETE FROM gym.${client.escapeIdentifier(shape.name)} WHERE tenant_id = $1`, [tenantId]);
  },
  async page(client: pg.Client, tenantId: string, shape: TableShape, after: string | null) {
    const table = 'gym.' + client.escapeIdentifier(shape.name);
    const keys = shape.keys.map((key) => client.escapeIdentifier(key));
    const { rows } = await client.query<{ body: string }>(
      `
      SELECT to_jsonb(t)::text AS body FROM ${table} AS t
      CROSS JOIN jsonb_populate_record(NULL::${table}, COALESCE($2::jsonb, '{}'::jsonb)) AS k
      WHERE t.tenant_id = $1 AND ($2::jsonb IS NULL OR
        ROW(${keys.map((key) => 't.' + key).join(',')}) > ROW(${keys.map((key) => 'k.' + key).join(',')}))
      ORDER BY ${keys.map((key) => 't.' + key).join(',')} LIMIT 500`,
      [tenantId, after],
    );
    return rows.map((row) => row.body);
  },
  insert(client: pg.Client, tenantId: string, shape: TableShape, rows: string[]) {
    const table = 'gym.' + client.escapeIdentifier(shape.name);
    const fields = shape.fields.map((field) => client.escapeIdentifier(field)).join(',');
    return client.query(
      `INSERT INTO ${table} (${fields})
      SELECT ${fields} FROM jsonb_populate_recordset(NULL::${table}, $2::jsonb) WHERE tenant_id = $1`,
      [tenantId, '[' + rows.join(',') + ']'],
    );
  },
  async amounts(client: pg.Client, tenantId: string, shape: TableShape) {
    if (!shape.money.length) return {};
    const sums = shape.money.map((column) => {
      const name = client.escapeIdentifier(column);
      return `COALESCE(sum(${name}),0)::text AS ${name}`;
    });
    return (
      await client.query<Record<string, string>>(
        `SELECT ${sums.join(',')} FROM gym.${client.escapeIdentifier(shape.name)} WHERE tenant_id = $1`,
        [tenantId],
      )
    ).rows[0]!;
  },
  async identityLinks(client: pg.Client, tenantId: string) {
    return (
      await client.query(
        `SELECT id AS "userId", identity_id AS "identityId", kind, status, updated_at AS "changedAt"
      FROM gym.users WHERE tenant_id = $1`,
        [tenantId],
      )
    ).rows;
  },
};
