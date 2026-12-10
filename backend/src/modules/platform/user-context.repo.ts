import type { Permission } from '@gymos/shared';
import { platformDb, sql, vendorDb, withTenant } from '../../db/sql';

export interface TenantUserRow {
  id: string;
  identityId: string;
  kind: 'STAFF' | 'MEMBER';
  status: 'INVITED' | 'ACTIVE' | 'DISABLED';
  allBranches: boolean;
  roleKey: string | null;
  permissions: Permission[];
  branchIds: string[];
  memberId: string | null;
}

export const userContextRepo = {
  activeSession(sessionId: string, subjectId: string, portal: 'VENDOR' | 'STAFF' | 'MEMBER') {
    const db = portal === 'VENDOR' ? vendorDb() : platformDb();
    return db.maybeOne(
      sql`
      SELECT id FROM platform.sessions WHERE id = $1 AND subject_id = $2 AND portal = $3
        AND revoked_at IS NULL AND expires_at > now()`,
      [sessionId, subjectId, portal],
    );
  },
  loadTenantUser(tenantId: string, userId: string): Promise<TenantUserRow | null> {
    return withTenant(tenantId, (db) =>
      db.maybeOne<TenantUserRow>(
        sql`SELECT u.id, u.identity_id AS "identityId", u.kind, u.status, u.all_branches AS "allBranches",
                   r.key AS "roleKey",
                   COALESCE(array_agg(DISTINCT rp.permission) FILTER (WHERE rp.permission IS NOT NULL), '{}') AS permissions,
                   COALESCE(array_agg(DISTINCT ub.branch_id) FILTER (WHERE ub.branch_id IS NOT NULL), '{}') AS "branchIds",
                   (SELECT m.id FROM gym.members m WHERE m.tenant_id = u.tenant_id AND m.user_id = u.id) AS "memberId"
            FROM gym.users u
            LEFT JOIN gym.roles r            ON r.tenant_id = u.tenant_id AND r.id = u.role_id
            LEFT JOIN gym.role_permissions rp ON rp.tenant_id = u.tenant_id AND rp.role_id = u.role_id
            LEFT JOIN gym.user_branches ub    ON ub.tenant_id = u.tenant_id AND ub.user_id = u.id
            WHERE u.tenant_id = $1 AND u.id = $2
            GROUP BY u.id, r.key`,
        [tenantId, userId],
      ),
    );
  },

  loadVendorAdmin(id: string) {
    return vendorDb().maybeOne<{
      id: string;
      email: string;
      fullName: string;
      role: 'SUPER_ADMIN' | 'SUPPORT' | 'FINANCE';
      status: string;
    }>(
      sql`SELECT id, email::text AS email, full_name AS "fullName", role, status FROM platform.vendor_admins WHERE id = $1`,
      [id],
    );
  },

  findKioskByToken(tokenHash: string, tenantId?: string) {
    if (tenantId)
      return withTenant(tenantId, (db) =>
        db.maybeOne<{ kioskId: string; tenantId: string; branchId: string }>(
          sql`
      SELECT id AS "kioskId", tenant_id AS "tenantId", branch_id AS "branchId"
      FROM gym.kiosk_devices WHERE tenant_id = $1 AND token_hash = $2 AND revoked_at IS NULL`,
          [tenantId, tokenHash],
        ),
      );
    return platformDb().maybeOne<{ kioskId: string; tenantId: string; branchId: string }>(
      sql`SELECT kiosk_id AS "kioskId", tenant_id AS "tenantId", branch_id AS "branchId" FROM platform.find_kiosk_by_token($1)`,
      [tokenHash],
    );
  },
};
