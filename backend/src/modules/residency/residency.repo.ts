import { sql, type Db } from '../../db/sql';
import type { TenantSeed } from './residency-copy.repo';

type Mode = 'SHARED' | 'DEDICATED';
export interface Move {
  id: string;
  tenantId: string;
  actorId: string;
  reason: string;
  fromMode: Mode;
  toMode: Mode;
  fromRef: string | null;
  toRef: string | null;
  fromStoreId: string | null;
  state: 'QUEUED' | 'COPYING' | 'COMPLETE' | 'FAILED';
  repair: boolean;
  verification: Record<string, { rows: number; totalsPaise: Record<string, string> }> | null;
  failure: string | null;
  createdAt: Date;
  finishedAt: Date | null;
}
interface Registry extends TenantSeed {
  mode: Mode;
  profile: string | null;
  storeId: string | null;
  hostname: string | null;
  status: string;
}
const MOVE = sql`id, tenant_id AS "tenantId", actor_id AS "actorId", reason, from_mode AS "fromMode", to_mode AS "toMode",
  from_ref AS "fromRef", to_ref AS "toRef", from_store_id AS "fromStoreId", state, repair, verification, failure,
  created_at AS "createdAt", finished_at AS "finishedAt"`;

export const residencyRepo = {
  connections: (db: Db, tenantId: string) =>
    db.many<{ profile: string; label: string }>(
      sql`SELECT profile, label
      FROM platform.residency_connections WHERE tenant_id = $1 ORDER BY created_at DESC, profile`,
      [tenantId],
    ),
  credential: (db: Db, tenantId: string, profile: string) =>
    db.maybeOne<{ encryptedUrl: string }>(
      sql`SELECT encrypted_url AS "encryptedUrl"
      FROM platform.residency_connections WHERE tenant_id = $1 AND profile = $2`,
      [tenantId, profile],
    ),
  addConnection: (db: Db, tenantId: string, profile: string, label: string, ciphertext: string) =>
    db.one<{ profile: string; label: string }>(
      sql`INSERT INTO platform.residency_connections (tenant_id, profile, label, encrypted_url)
      VALUES ($1, $2, $3, $4) RETURNING profile, label`,
      [tenantId, profile, label, ciphertext],
    ),
  routeLock: (db: Db, tenantId: string) =>
    db.exec(sql`SELECT pg_advisory_xact_lock(hashtextextended($1::text, 34170))`, [tenantId]),
  workerLock: (db: Db, id: string) =>
    db.one<{ acquired: boolean }>(
      sql`
    SELECT pg_try_advisory_lock(hashtextextended($1::text, 34171)) AS acquired`,
      [id],
    ),
  centralStore: (db: Db) =>
    db.one<{ id: string }>(
      sql`SELECT store_id AS id FROM platform.residency_store WHERE singleton AND dedicated_tenant_id IS NULL`,
    ),
  registry: (db: Db, tenantId: string) =>
    db.one<Registry>(
      sql`SELECT t.id, t.slug::text, t.gym_code AS "gymCode", t.name, t.status,
    t.owner_name AS "ownerName", t.owner_email::text AS "ownerEmail", d.hostname::text,
    COALESCE(c.mode, 'SHARED') AS mode, c.secret_ref AS profile, c.store_id AS "storeId"
    FROM platform.tenants t LEFT JOIN platform.tenant_database_configs c ON c.tenant_id = t.id
    LEFT JOIN platform.tenant_domains d ON d.tenant_id = t.id AND d.is_primary
    WHERE t.id = $1`,
      [tenantId],
    ),
  moves: (db: Db, tenantId: string) =>
    db.many<Move>(
      sql`
    SELECT ${MOVE} FROM platform.tenant_database_moves WHERE tenant_id = $1 ORDER BY id DESC LIMIT 10`,
      [tenantId],
    ),
  byId: (db: Db, tenantId: string, moveId: string) =>
    db.one<Move>(
      sql`
    SELECT ${MOVE} FROM platform.tenant_database_moves WHERE tenant_id = $1 AND id = $2`,
      [tenantId, moveId],
    ),
  request: (
    db: Db,
    t: Registry,
    vendorId: string,
    x: { mode: Mode; profile: string | null; reason: string; repair: boolean },
  ) =>
    db.one<Move>(
      sql`INSERT INTO platform.tenant_database_moves
      (tenant_id, actor_id, reason, from_mode, to_mode, from_ref, from_store_id, to_ref, repair)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING ${MOVE}`,
      [t.id, vendorId, x.reason, t.mode, x.mode, t.profile, t.storeId, x.profile, x.repair],
    ),
  copying: (db: Db, tenantId: string, id: string) =>
    db.exec(
      sql`UPDATE platform.tenant_database_moves SET state = 'COPYING'
    WHERE tenant_id = $1 AND id = $2 AND state IN ('QUEUED','COPYING')`,
      [tenantId, id],
    ),
  fail: (db: Db, tenantId: string, id: string, message: string) =>
    db.exec(
      sql`UPDATE platform.tenant_database_moves
    SET state = 'FAILED', failure = $3, finished_at = now() WHERE tenant_id = $1 AND id = $2 AND state IN ('QUEUED','COPYING')`,
      [tenantId, id, message],
    ),
  repoint: (db: Db, move: Move, destinationId: string | null) =>
    db.exec(
      sql`INSERT INTO platform.tenant_database_configs
    (tenant_id, mode, secret_ref, store_id) VALUES ($1,$2,$3,$4)
    ON CONFLICT (tenant_id) DO UPDATE SET mode = EXCLUDED.mode, secret_ref = EXCLUDED.secret_ref,
      store_id = EXCLUDED.store_id, updated_at = now()`,
      [move.tenantId, move.toMode, move.toRef, destinationId],
    ),
  finish: (db: Db, move: Move, verification: Move['verification']) =>
    db.exec(
      sql`UPDATE platform.tenant_database_moves
    SET state = 'COMPLETE', verification = $3, finished_at = now() WHERE tenant_id = $1 AND id = $2 AND state = 'COPYING'`,
      [move.tenantId, move.id, verification],
    ),
  async replaceIdentityLinks(db: Db, tenantId: string, rows: unknown[]) {
    await db.exec(sql`DELETE FROM platform.dedicated_identity_links WHERE tenant_id = $1`, [tenantId]);
    await db.exec(
      sql`INSERT INTO platform.dedicated_identity_links (tenant_id, identity_id, user_id, kind, status, changed_at)
      SELECT $1, "identityId", "userId", kind, status, "changedAt"
      FROM jsonb_to_recordset($2::jsonb) AS x("identityId" uuid, "userId" uuid, kind text, status text, "changedAt" timestamptz)`,
      [tenantId, JSON.stringify(rows)],
    );
  },
  unpublishedIdentities: (db: Db, tenantId: string, rows: unknown[]) =>
    db.one<{ n: number }>(
      sql`
    SELECT count(*)::int AS n FROM jsonb_to_recordset($2::jsonb) AS x("identityId" uuid, "userId" uuid, kind text)
    WHERE NOT EXISTS (SELECT FROM platform.dedicated_identity_links AS link
      WHERE link.tenant_id = $1 AND link.identity_id = x."identityId" AND link.user_id = x."userId" AND link.kind = x.kind)`,
      [tenantId, JSON.stringify(rows)],
    ),
};
