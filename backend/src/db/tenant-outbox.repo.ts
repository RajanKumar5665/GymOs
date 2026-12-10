import { sql, type Db } from './sql';

export const tenantOutboxRepo = {
  enqueue: (db: Db, tenantId: string, kind: 'AUDIT' | 'JOB', payload: object) =>
    db.exec(sql`INSERT INTO gym.residency_outbox (tenant_id, kind, payload) VALUES ($1,$2,$3)`, [
      tenantId,
      kind,
      JSON.stringify(payload),
    ]),
  pending: (db: Db, tenantId: string) =>
    db.many<{ id: string; kind: 'AUDIT' | 'JOB' | 'IDENTITY'; payload: unknown }>(
      sql`SELECT id, kind, payload FROM gym.residency_outbox WHERE tenant_id = $1 ORDER BY id LIMIT 100`,
      [tenantId],
    ),
  acknowledge: (db: Db, tenantId: string, ids: string[]) =>
    db.exec(sql`DELETE FROM gym.residency_outbox WHERE tenant_id = $1 AND id = ANY($2::uuid[])`, [tenantId, ids]),
  receipt: (db: Db, tenantId: string, eventId: string) =>
    db.exec(
      sql`
    INSERT INTO platform.residency_receipts (tenant_id, event_id) VALUES ($1,$2)
    ON CONFLICT DO NOTHING`,
      [tenantId, eventId],
    ),
  identity: (db: Db, tenantId: string, payload: unknown) =>
    db.exec(
      sql`
    INSERT INTO platform.dedicated_identity_links (tenant_id, identity_id, user_id, kind, status, changed_at)
    SELECT $1, "identityId", "userId", kind, status, "changedAt"
    FROM jsonb_to_record($2::jsonb) AS x("identityId" uuid, "userId" uuid, kind text, status text, "changedAt" timestamptz)
    ON CONFLICT (tenant_id, identity_id, kind) DO UPDATE SET user_id = EXCLUDED.user_id,
      status = EXCLUDED.status, changed_at = EXCLUDED.changed_at
    WHERE platform.dedicated_identity_links.changed_at <= EXCLUDED.changed_at`,
      [tenantId, JSON.stringify(payload)],
    ),
  updateIdentity: (db: Db, tenantId: string, payload: unknown) =>
    db.exec(
      sql`
    UPDATE platform.dedicated_identity_links AS link SET status = x.status, changed_at = x."changedAt"
    FROM jsonb_to_record($2::jsonb) AS x("identityId" uuid, "userId" uuid, kind text, status text, "changedAt" timestamptz)
    WHERE link.tenant_id = $1 AND link.identity_id = x."identityId" AND link.user_id = x."userId"
      AND link.kind = x.kind AND link.changed_at <= x."changedAt"`,
      [tenantId, JSON.stringify(payload)],
    ),
  tenants: (db: Db) =>
    db.many<{ tenantId: string }>(sql`
    SELECT c.tenant_id AS "tenantId" FROM platform.tenant_database_configs c
    WHERE (c.mode = 'DEDICATED' OR EXISTS (
      SELECT FROM platform.tenant_database_moves m WHERE m.tenant_id = c.tenant_id AND m.state = 'COMPLETE'
    )) AND NOT EXISTS (
      SELECT FROM platform.tenant_database_moves m WHERE m.tenant_id = c.tenant_id AND m.state = 'COPYING'
    )`),
};
