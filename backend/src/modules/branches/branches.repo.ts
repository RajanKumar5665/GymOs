import type { Branch } from '@gymos/shared';
import { sql, type Db } from '../../db/sql';

const COLS = sql`id, name, code, state_code AS "stateCode", gstin, address, is_active AS "isActive"`;

export const branchesRepo = {
  list(db: Db, tenantId: string, scope: string[] | null) {
    return db.many<Branch>(
      sql`SELECT ${COLS} FROM gym.branches
          WHERE tenant_id = $1 AND ($2::uuid[] IS NULL OR id = ANY($2::uuid[]))
          ORDER BY created_at`,
      [tenantId, scope],
    );
  },
  get(db: Db, tenantId: string, id: string) {
    return db.maybeOne<Branch>(sql`SELECT ${COLS} FROM gym.branches WHERE tenant_id = $1 AND id = $2`, [tenantId, id]);
  },
  first(db: Db, tenantId: string) {
    return db.maybeOne<Branch>(
      sql`SELECT ${COLS} FROM gym.branches WHERE tenant_id = $1 AND is_active ORDER BY created_at LIMIT 1`,
      [tenantId],
    );
  },
  async count(db: Db, tenantId: string) {
    return (
      await db.one<{ n: number }>(sql`SELECT count(*)::int AS n FROM gym.branches WHERE tenant_id = $1 AND is_active`, [
        tenantId,
      ])
    ).n;
  },
  insert(
    db: Db,
    tenantId: string,
    b: {
      name: string;
      code: string;
      stateCode?: string | null;
      gstin?: string | null;
      address: object;
      latitude?: number;
      longitude?: number;
      qrSecretEnc: string;
    },
  ) {
    return db.one<Branch>(
      sql`INSERT INTO gym.branches (tenant_id, name, code, state_code, gstin, address, latitude, longitude, qr_secret_enc)
          VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
          ON CONFLICT (tenant_id, code) DO NOTHING
          RETURNING ${COLS}`,
      [
        tenantId,
        b.name,
        b.code,
        b.stateCode ?? null,
        b.gstin ?? null,
        JSON.stringify(b.address),
        b.latitude ?? null,
        b.longitude ?? null,
        b.qrSecretEnc,
      ],
    );
  },
  update(
    db: Db,
    tenantId: string,
    id: string,
    b: { name: string; stateCode?: string | null; gstin?: string | null; address: object },
  ) {
    return db.one<Branch>(
      sql`UPDATE gym.branches SET name = $3, state_code = $4, gstin = $5, address = $6
          WHERE tenant_id = $1 AND id = $2 RETURNING ${COLS}`,
      [tenantId, id, b.name, b.stateCode ?? null, b.gstin ?? null, JSON.stringify(b.address)],
    );
  },
  qrSecret(db: Db, tenantId: string, id: string) {
    return db.maybeOne<{ qrSecretEnc: string; isActive: boolean }>(
      sql`SELECT qr_secret_enc AS "qrSecretEnc", is_active AS "isActive" FROM gym.branches WHERE tenant_id = $1 AND id = $2`,
      [tenantId, id],
    );
  },
};
