import { sql, type Db } from '../../db/sql';

export const staffAccountRepo = {
  lockIdentity: (db: Db, id: string) =>
    db.one<{ passwordHash: string | null }>(
      sql`SELECT password_hash AS "passwordHash" FROM platform.identities WHERE id = $1 AND status = 'ACTIVE' FOR UPDATE`,
      [id],
    ),
  cancelPending: (db: Db, tenantId: string, identityId: string) =>
    db.exec(
      sql`
    UPDATE platform.staff_password_resets SET consumed_at = now()
    WHERE tenant_id = $1 AND identity_id = $2 AND consumed_at IS NULL`,
      [tenantId, identityId],
    ),
  issue: (db: Db, tenantId: string, identityId: string, hash: string) =>
    db.exec(
      sql`
    INSERT INTO platform.staff_password_resets (tenant_id, identity_id, token_hash, expires_at)
    VALUES ($1, $2, $3, now() + interval '30 minutes')`,
      [tenantId, identityId, hash],
    ),
  valid: (db: Db, tenantId: string, hash: string) =>
    db.maybeOne<{ identityId: string }>(
      sql`
    SELECT identity_id AS "identityId"
    FROM platform.staff_password_resets
    WHERE tenant_id = $1 AND token_hash = $2 AND consumed_at IS NULL AND expires_at > now()`,
      [tenantId, hash],
    ),
  claim: (db: Db, tenantId: string, hash: string) =>
    db.exec(
      sql`
    UPDATE platform.staff_password_resets SET consumed_at = now()
    WHERE tenant_id = $1 AND token_hash = $2 AND consumed_at IS NULL AND expires_at > now()`,
      [tenantId, hash],
    ),
  setPassword: (db: Db, id: string, passwordHash: string) =>
    db.exec(
      sql`
    UPDATE platform.identities SET password_hash = $2, failed_logins = 0, locked_until = NULL WHERE id = $1`,
      [id, passwordHash],
    ),
  revokeIdentitySessions: (db: Db, identityId: string) =>
    db.exec(
      sql`
    UPDATE platform.sessions SET revoked_at = now() WHERE subject_id = $1 AND portal = 'STAFF' AND revoked_at IS NULL`,
      [identityId],
    ),
  listSessions: (db: Db, tenantId: string, identityId: string) =>
    db.many<{
      id: string;
      userAgent: string | null;
      createdAt: Date;
      expiresAt: Date;
    }>(
      sql`
    SELECT id, user_agent AS "userAgent", created_at AS "createdAt", expires_at AS "expiresAt"
    FROM platform.sessions WHERE tenant_id = $1 AND subject_id = $2 AND portal = 'STAFF'
      AND revoked_at IS NULL AND rotated_at IS NULL AND expires_at > now()
    ORDER BY created_at DESC LIMIT 50`,
      [tenantId, identityId],
    ),
  sessionFamily: (db: Db, tenantId: string, identityId: string, sessionId: string) =>
    db.maybeOne<{ familyId: string }>(
      sql`
    SELECT family_id AS "familyId" FROM platform.sessions
    WHERE tenant_id = $1 AND subject_id = $2 AND id = $3 AND portal = 'STAFF'`,
      [tenantId, identityId, sessionId],
    ),
};
