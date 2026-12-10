import type pg from 'pg';

export interface TenantRoute {
  mode: 'SHARED' | 'DEDICATED';
  profile: string | null;
  storeId: string | null;
  frozen: boolean;
  encryptedUrl: string | null;
}

const key = 'hashtextextended($1::text, 34170)';

export const residencyRoutingRepo = {
  lockForRequest: (client: pg.PoolClient, tenantId: string) =>
    client.query(`SELECT pg_advisory_lock_shared(${key})`, [tenantId]),
  unlockForRequest: (client: pg.PoolClient, tenantId: string) =>
    client.query(`SELECT pg_advisory_unlock_shared(${key})`, [tenantId]),
  read: async (client: pg.PoolClient, tenantId: string) => {
    const result = await client.query<TenantRoute>(
      `
      SELECT c.mode, c.secret_ref AS profile, c.store_id AS "storeId", s.encrypted_url AS "encryptedUrl",
        EXISTS (SELECT FROM platform.tenant_database_moves m WHERE m.tenant_id = c.tenant_id AND m.state = 'COPYING') AS frozen
      FROM platform.tenant_database_configs c
      LEFT JOIN platform.residency_connections s ON s.tenant_id = c.tenant_id AND s.profile = c.secret_ref
      WHERE c.tenant_id = $1`,
      [tenantId],
    );
    return (
      result.rows[0] ?? ({ mode: 'SHARED', profile: null, storeId: null, frozen: false, encryptedUrl: null } as const)
    );
  },
  storeMatches: async (client: pg.PoolClient, tenantId: string, storeId: string) =>
    (
      await client.query(`SELECT FROM platform.residency_store WHERE dedicated_tenant_id = $1 AND store_id = $2`, [
        tenantId,
        storeId,
      ])
    ).rowCount === 1,
};
