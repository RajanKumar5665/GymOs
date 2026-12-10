import type { Permission, StaffUser } from '@gymos/shared';
import { sql, type Db } from '../../db/sql';
import { displayIdentities } from '../../db/identity-display.repo';

const STAFF_COLS = sql`u.id, u.identity_id AS "identityId",
  r.key AS "roleKey", r.name AS "roleName", u.status, u.all_branches AS "allBranches"`;
type StaffRecord = Omit<StaffUser, 'fullName' | 'email' | 'phone'>;

async function withProfiles(db: Db, rows: StaffRecord[]): Promise<StaffUser[]> {
  const people = await displayIdentities(
    db,
    rows.map((row) => row.identityId),
  );
  return rows
    .flatMap((row) => {
      const person = people.get(row.identityId);
      return person ? [{ ...row, fullName: person.fullName, email: person.email, phone: person.phone }] : [];
    })
    .sort(
      (a, b) => Number(b.roleKey === 'OWNER') - Number(a.roleKey === 'OWNER') || a.fullName.localeCompare(b.fullName),
    );
}

export const staffRepo = {
  // ── roles ──
  async upsertRole(db: Db, tenantId: string, key: string, name: string, isSystem: boolean) {
    return db.one<{ id: string }>(
      sql`INSERT INTO gym.roles (tenant_id, key, name, is_system) VALUES ($1, $2, $3, $4)
          ON CONFLICT (tenant_id, key) DO UPDATE SET name = EXCLUDED.name
          RETURNING id`,
      [tenantId, key, name, isSystem],
    );
  },
  async grantPermissions(db: Db, tenantId: string, roleId: string, permissions: readonly Permission[]) {
    await db.exec(
      sql`INSERT INTO gym.role_permissions (tenant_id, role_id, permission)
          SELECT $1, $2, unnest($3::text[]) ON CONFLICT DO NOTHING`,
      [tenantId, roleId, permissions],
    );
  },
  roleByKey(db: Db, tenantId: string, key: string) {
    return db.maybeOne<{ id: string; key: string; name: string }>(
      sql`SELECT id, key, name FROM gym.roles WHERE tenant_id = $1 AND key = $2`,
      [tenantId, key],
    );
  },
  listRoles(db: Db, tenantId: string) {
    return db.many<{ id: string; key: string; name: string; isSystem: boolean; permissions: Permission[] }>(
      sql`SELECT r.id, r.key, r.name, r.is_system AS "isSystem",
                 COALESCE(array_agg(rp.permission ORDER BY rp.permission) FILTER (WHERE rp.permission IS NOT NULL), '{}') AS permissions
          FROM gym.roles r
          LEFT JOIN gym.role_permissions rp ON rp.tenant_id = r.tenant_id AND rp.role_id = r.id
          WHERE r.tenant_id = $1
          GROUP BY r.id ORDER BY r.is_system DESC, r.name`,
      [tenantId],
    );
  },

  // ── users ──
  findUser(db: Db, tenantId: string, identityId: string, kind: 'STAFF' | 'MEMBER') {
    return db.maybeOne<{ id: string; status: string }>(
      sql`SELECT id, status FROM gym.users WHERE tenant_id = $1 AND identity_id = $2 AND kind = $3`,
      [tenantId, identityId, kind],
    );
  },
  insertUser(
    db: Db,
    tenantId: string,
    u: { identityId: string; kind: 'STAFF' | 'MEMBER'; roleId: string | null; allBranches: boolean },
  ) {
    return db.one<{ id: string }>(
      sql`INSERT INTO gym.users (tenant_id, identity_id, kind, role_id, all_branches, status)
          VALUES ($1, $2, $3, $4, $5, 'ACTIVE') RETURNING id`,
      [tenantId, u.identityId, u.kind, u.roleId, u.allBranches],
    );
  },
  async reactivateStaff(db: Db, tenantId: string, userId: string, roleId: string, allBranches: boolean) {
    await db.exec(
      sql`UPDATE gym.users SET status = 'ACTIVE', role_id = $3, all_branches = $4 WHERE tenant_id = $1 AND id = $2`,
      [tenantId, userId, roleId, allBranches],
    );
  },
  async setBranches(db: Db, tenantId: string, userId: string, branchIds: string[]) {
    await db.exec(sql`DELETE FROM gym.user_branches WHERE tenant_id = $1 AND user_id = $2`, [tenantId, userId]);
    if (branchIds.length) {
      await db.exec(
        sql`INSERT INTO gym.user_branches (tenant_id, user_id, branch_id)
            SELECT $1, $2, b.id FROM gym.branches b WHERE b.tenant_id = $1 AND b.id = ANY($3::uuid[])`,
        [tenantId, userId, branchIds],
      );
    }
  },
  async listStaff(db: Db, tenantId: string) {
    return withProfiles(
      db,
      await db.many<StaffRecord>(
        sql`SELECT ${STAFF_COLS}
          FROM gym.users u
          LEFT JOIN gym.roles r ON r.tenant_id = u.tenant_id AND r.id = u.role_id
          WHERE u.tenant_id = $1 AND u.kind = 'STAFF'`,
        [tenantId],
      ),
    );
  },
  async getStaff(db: Db, tenantId: string, userId: string) {
    const row = await db.maybeOne<StaffRecord>(
      sql`SELECT ${STAFF_COLS}
          FROM gym.users u
          LEFT JOIN gym.roles r ON r.tenant_id = u.tenant_id AND r.id = u.role_id
          WHERE u.tenant_id = $1 AND u.id = $2 AND u.kind = 'STAFF'`,
      [tenantId, userId],
    );
    return row ? ((await withProfiles(db, [row]))[0] ?? null) : null;
  },
  async setStatus(db: Db, tenantId: string, userId: string, status: 'ACTIVE' | 'DISABLED') {
    await db.exec(sql`UPDATE gym.users SET status = $3 WHERE tenant_id = $1 AND id = $2`, [tenantId, userId, status]);
  },
  async countActiveStaff(db: Db, tenantId: string) {
    return (
      await db.one<{ n: number }>(
        sql`SELECT count(*)::int AS n FROM gym.users WHERE tenant_id = $1 AND kind = 'STAFF' AND status = 'ACTIVE'`,
        [tenantId],
      )
    ).n;
  },

  // ── invitations (platform table, written inside the tenant transaction) ──
  insertInvitation(
    db: Db,
    i: {
      tenantId: string;
      email: string;
      fullName: string;
      phone: string | null;
      roleKey: string;
      branchIds: string[];
      allBranches: boolean;
      tokenHash: string;
      ttlHours: number;
      invitedByType: 'VENDOR' | 'USER' | 'SYSTEM';
      invitedBy: string | null;
    },
  ) {
    return (db.control ?? db).one<{ id: string; expiresAt: Date }>(
      sql`INSERT INTO platform.invitations
            (tenant_id, email, full_name, phone, role_key, branch_ids, all_branches, token_hash, expires_at, invited_by_type, invited_by)
          VALUES ($1, $2, $3, $4, $5, $6, $7, $8, now() + make_interval(hours => $9), $10, $11)
          RETURNING id, expires_at AS "expiresAt"`,
      [
        i.tenantId,
        i.email,
        i.fullName,
        i.phone,
        i.roleKey,
        i.branchIds,
        i.allBranches,
        i.tokenHash,
        i.ttlHours,
        i.invitedByType,
        i.invitedBy,
      ],
    );
  },
  async revokePendingInvitations(db: Db, tenantId: string, email: string) {
    await (db.control ?? db).exec(
      sql`UPDATE platform.invitations SET revoked_at = now()
          WHERE tenant_id = $1 AND email = $2 AND consumed_at IS NULL AND revoked_at IS NULL`,
      [tenantId, email],
    );
  },
  listPendingInvitations(db: Db, tenantId: string) {
    return (db.control ?? db).many<{
      id: string;
      email: string;
      fullName: string;
      roleKey: string;
      expiresAt: string;
      createdAt: string;
    }>(
      sql`SELECT id, email::text AS email, full_name AS "fullName", role_key AS "roleKey", expires_at AS "expiresAt", created_at AS "createdAt"
          FROM platform.invitations
          WHERE tenant_id = $1 AND consumed_at IS NULL AND revoked_at IS NULL AND expires_at > now() AND role_key <> 'OWNER'
          ORDER BY created_at DESC`,
      [tenantId],
    );
  },
};
