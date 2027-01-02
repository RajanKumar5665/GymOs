import { platformDb, sql, type Db } from '../../db/sql';

export interface IdentityRow {
  id: string;
  phoneVerifiedAt: Date | null;
  phone: string | null;
  email: string | null;
  fullName: string;
  passwordHash: string | null;
  status: 'ACTIVE' | 'LOCKED' | 'DELETED';
  failedLogins: number;
  lockedUntil: Date | null;
}

const IDENTITY_COLS = sql`id, phone, phone_verified_at AS "phoneVerifiedAt", email::text AS email, full_name AS "fullName", password_hash AS "passwordHash",
  status, failed_logins AS "failedLogins", locked_until AS "lockedUntil"`;

export interface SessionRow {
  id: string;
  subjectType: 'IDENTITY' | 'VENDOR';
  portal: 'VENDOR' | 'STAFF' | 'MEMBER';
  subjectId: string;
  familyId: string;
  tenantId: string | null;
  expiresAt: Date;
  rotatedAt: Date | null;
  revokedAt: Date | null;
}

export interface MembershipRef {
  tenantId: string;
  userId: string;
  kind: 'STAFF' | 'MEMBER';
  status: 'INVITED' | 'ACTIVE' | 'DISABLED';
}

export interface InvitationRow {
  id: string;
  tenantId: string;
  email: string;
  fullName: string;
  phone: string | null;
  roleKey: string;
  branchIds: string[];
  allBranches: boolean;
  expiresAt: Date;
  consumedAt: Date | null;
  revokedAt: Date | null;
}

export const authRepo = {
  lockInvitationTenant(db: Db, tenantId: string) {
    return db.one(sql`SELECT id FROM platform.tenants WHERE id = $1 FOR UPDATE`, [tenantId]);
  },
  recordOwnerLogin(db: Db, tenantId: string, identityId: string) {
    return db.exec(
      sql`UPDATE platform.tenants SET first_owner_login_at = now()
      WHERE id = $1 AND owner_identity_id = $2 AND first_owner_login_at IS NULL AND lifecycle IS NOT NULL`,
      [tenantId, identityId],
    );
  },
  // ── identities ──
  findIdentityByPhone(db: Db, phone: string) {
    return db.maybeOne<IdentityRow>(sql`SELECT ${IDENTITY_COLS} FROM platform.identities WHERE phone = $1`, [phone]);
  },
  findIdentityByEmail(db: Db, email: string) {
    return db.maybeOne<IdentityRow>(sql`SELECT ${IDENTITY_COLS} FROM platform.identities WHERE email = $1`, [email]);
  },
  findIdentityById(db: Db, id: string) {
    return db.maybeOne<IdentityRow>(sql`SELECT ${IDENTITY_COLS} FROM platform.identities WHERE id = $1`, [id]);
  },
  createIdentity(
    db: Db,
    input: {
      phone?: string | null;
      email?: string | null;
      fullName: string;
      passwordHash?: string | null;
      phoneVerified?: boolean;
      emailVerified?: boolean;
    },
  ) {
    return db.one<IdentityRow>(
      sql`INSERT INTO platform.identities (phone, email, full_name, password_hash, phone_verified_at, email_verified_at)
          VALUES ($1, $2, $3, $4, CASE WHEN $5 THEN now() END, CASE WHEN $6 THEN now() END)
          RETURNING ${IDENTITY_COLS}`,
      [
        input.phone ?? null,
        input.email ?? null,
        input.fullName,
        input.passwordHash ?? null,
        !!input.phoneVerified,
        !!input.emailVerified,
      ],
    );
  },
  async markPhoneVerified(db: Db, id: string) {
    await db.exec(
      sql`UPDATE platform.identities SET phone_verified_at = COALESCE(phone_verified_at, now()) WHERE id = $1`,
      [id],
    );
  },
  async addPhone(db: Db, id: string, phone: string) {
    await db.exec(
      sql`UPDATE platform.identities SET phone = $2, phone_verified_at = now() WHERE id = $1 AND phone IS NULL`,
      [id, phone],
    );
  },
  async completeIdentity(
    db: Db,
    id: string,
    input: { email: string; passwordHash: string | null; fullName: string; phone?: string | null },
  ) {
    await db.exec(
      sql`UPDATE platform.identities
          SET email = COALESCE(email, $2), phone_verified_at = CASE WHEN $5::text IS NOT NULL AND (phone IS NULL OR phone = $5) THEN now() ELSE phone_verified_at END,
              password_hash = COALESCE(password_hash, $3), full_name = $4, phone = COALESCE(phone, $5)
          WHERE id = $1`,
      [id, input.email, input.passwordHash, input.fullName, input.phone ?? null],
    );
  },
  async updateName(db: Db, id: string, fullName: string) {
    await db.exec(sql`UPDATE platform.identities SET full_name = $2 WHERE id = $1`, [id, fullName]);
  },
  async recordFailedLogin(db: Db, id: string, lockAfter: number, lockMinutes: number) {
    await db.exec(
      sql`UPDATE platform.identities
          SET failed_logins = failed_logins + 1,
              locked_until = CASE WHEN failed_logins + 1 >= $2 THEN now() + make_interval(mins => $3) ELSE locked_until END
          WHERE id = $1`,
      [id, lockAfter, lockMinutes],
    );
  },
  async resetFailedLogins(db: Db, id: string) {
    await db.exec(sql`UPDATE platform.identities SET failed_logins = 0, locked_until = NULL WHERE id = $1`, [id]);
  },

  identityMemberships(db: Db, identityId: string) {
    return db.many<MembershipRef>(
      sql`SELECT tenant_id AS "tenantId", user_id AS "userId", kind, status FROM platform.identity_memberships($1)`,
      [identityId],
    );
  },

  tenantsByIds(db: Db, ids: string[]) {
    return db.many<{ id: string; slug: string; name: string; status: string }>(
      sql`SELECT id, slug::text AS slug, name, status FROM platform.tenants WHERE id = ANY($1::uuid[]) ORDER BY name`,
      [ids],
    );
  },

  // ── OTP ──
  async countRecentOtps(db: Db, phone: string, minutes: number) {
    const r = await db.one<{ n: number }>(
      sql`SELECT count(*)::int AS n FROM platform.otp_codes WHERE phone = $1 AND created_at > now() - make_interval(mins => $2)`,
      [phone, minutes],
    );
    return r.n;
  },
  async insertOtp(db: Db, phone: string, codeHash: string, ttlSeconds: number, ip: string | null) {
    await db.exec(
      sql`INSERT INTO platform.otp_codes (phone, code_hash, expires_at, ip) VALUES ($1, $2, now() + make_interval(secs => $3), $4)`,
      [phone, codeHash, ttlSeconds, ip],
    );
  },
  latestOtp(db: Db, phone: string) {
    return db.maybeOne<{ id: string; codeHash: string; attempts: number; expired: boolean }>(
      sql`SELECT id, code_hash AS "codeHash", attempts, (expires_at < now()) AS expired
          FROM platform.otp_codes WHERE phone = $1 AND consumed_at IS NULL
          ORDER BY created_at DESC LIMIT 1 FOR UPDATE`,
      [phone],
    );
  },
  async bumpOtpAttempts(db: Db, id: string) {
    await db.exec(sql`UPDATE platform.otp_codes SET attempts = attempts + 1 WHERE id = $1`, [id]);
  },
  async consumeOtp(db: Db, id: string) {
    await db.exec(sql`UPDATE platform.otp_codes SET consumed_at = now() WHERE id = $1`, [id]);
  },

  // ── sessions ──
  createSession(
    db: Db,
    s: {
      subjectType: 'IDENTITY' | 'VENDOR';
      portal: SessionRow['portal'];
      subjectId: string;
      familyId: string | null;
      tokenHash: string;
      tenantId: string | null;
      ttlDays: number;
      userAgent: string | null;
      ip: string | null;
    },
  ) {
    return db.one<{ id: string; familyId: string }>(
      sql`INSERT INTO platform.sessions (subject_type, subject_id, family_id, refresh_token_hash, tenant_id, expires_at, user_agent, ip, portal)
          VALUES ($1, $2, COALESCE($3, uuidv7()), $4, $5, now() + make_interval(days => $6), $7, $8, $9)
          RETURNING id, family_id AS "familyId"`,
      [s.subjectType, s.subjectId, s.familyId, s.tokenHash, s.tenantId, s.ttlDays, s.userAgent, s.ip, s.portal],
    );
  },
  findSessionByHash(db: Db, hash: string) {
    return db.maybeOne<SessionRow>(
      sql`SELECT id, subject_type AS "subjectType", subject_id AS "subjectId", family_id AS "familyId", tenant_id AS "tenantId", portal,
                 expires_at AS "expiresAt", rotated_at AS "rotatedAt", revoked_at AS "revokedAt"
          FROM platform.sessions WHERE refresh_token_hash = $1 FOR UPDATE`,
      [hash],
    );
  },
  async markRotated(db: Db, id: string) {
    await db.exec(sql`UPDATE platform.sessions SET rotated_at = now() WHERE id = $1`, [id]);
  },
  async revokeFamily(db: Db, familyId: string) {
    await db.exec(sql`UPDATE platform.sessions SET revoked_at = now() WHERE family_id = $1 AND revoked_at IS NULL`, [
      familyId,
    ]);
  },
  async setSessionTenant(db: Db, familyId: string, tenantId: string | null) {
    await db.exec(sql`UPDATE platform.sessions SET tenant_id = $2 WHERE family_id = $1 AND revoked_at IS NULL`, [
      familyId,
      tenantId,
    ]);
  },
  sessionById(db: Db, id: string) {
    return db.maybeOne<{ familyId: string; revokedAt: Date | null }>(
      sql`SELECT family_id AS "familyId", revoked_at AS "revokedAt" FROM platform.sessions WHERE id = $1`,
      [id],
    );
  },

  // ── vendor admins ──
  findVendorByEmail(db: Db, email: string) {
    return db.maybeOne<{
      id: string;
      email: string;
      fullName: string;
      role: string;
      passwordHash: string;
      mfaSecretEnc: string | null;
      status: string;
      failedLogins: number;
      lockedUntil: Date | null;
    }>(
      sql`SELECT id, email::text AS email, full_name AS "fullName", role, password_hash AS "passwordHash",
                 mfa_secret_enc AS "mfaSecretEnc", status, failed_logins AS "failedLogins", locked_until AS "lockedUntil"
          FROM platform.vendor_admins WHERE email = $1 OR phone = $1::text`,
      [email],
    );
  },
  async vendorFailedLogin(db: Db, id: string) {
    await db.exec(
      sql`UPDATE platform.vendor_admins SET failed_logins = failed_logins + 1,
            locked_until = CASE WHEN failed_logins + 1 >= 5 THEN now() + interval '30 minutes' ELSE locked_until END
          WHERE id = $1`,
      [id],
    );
  },
  async vendorResetFailed(db: Db, id: string) {
    await db.exec(sql`UPDATE platform.vendor_admins SET failed_logins = 0, locked_until = NULL WHERE id = $1`, [id]);
  },
  createVendorAdmin(
    db: Db,
    input: {
      email: string;
      phone?: string;
      fullName: string;
      passwordHash: string;
      role: string;
      mfaSecretEnc: string | null;
    },
  ) {
    return db.one<{ id: string }>(
      sql`INSERT INTO platform.vendor_admins (email, full_name, password_hash, role, mfa_secret_enc, phone)
          VALUES ($1, $2, $3, $4, $5, $6)
          ON CONFLICT (email) DO UPDATE SET full_name = EXCLUDED.full_name, password_hash = EXCLUDED.password_hash,
                                            role = EXCLUDED.role, mfa_secret_enc = EXCLUDED.mfa_secret_enc,
                                            phone = COALESCE(EXCLUDED.phone, platform.vendor_admins.phone)
          RETURNING id`,
      [input.email, input.fullName, input.passwordHash, input.role, input.mfaSecretEnc, input.phone ?? null],
    );
  },

  // ── invitations ──
  findInvitationByHash(db: Db, hash: string, lock = false) {
    return db.maybeOne<InvitationRow>(
      sql`SELECT id, tenant_id AS "tenantId", email::text AS email, full_name AS "fullName", phone, role_key AS "roleKey",
                 branch_ids AS "branchIds", all_branches AS "allBranches", expires_at AS "expiresAt",
                 consumed_at AS "consumedAt", revoked_at AS "revokedAt"
          FROM platform.invitations WHERE token_hash = $1` + (lock ? ' FOR UPDATE' : ''),
      [hash],
    );
  },
  async consumeInvitation(db: Db, id: string) {
    await db.exec(sql`UPDATE platform.invitations SET consumed_at = now() WHERE id = $1`, [id]);
  },
  async setTenantOwner(db: Db, tenantId: string, identityId: string) {
    await db.exec(sql`UPDATE platform.tenants SET owner_identity_id = $2 WHERE id = $1`, [tenantId, identityId]);
  },

  defaultDb: platformDb,
};
