/**
 * Identity login (OTP for members, email+password for staff), refresh-token rotation,
 * tenant switching, invitation acceptance, vendor login with TOTP MFA.
 */
import type { MeResponse, TenantRef, AuthTokens } from '@gymos/shared';
import { ROLE_LABELS, type SystemRole } from '@gymos/shared';
import { config } from '../../config';
import { platformDb, vendorDb, withPlatform, withTenant, withVendor, type Db } from '../../db/sql';
import { tenantOutboxRepo } from '../../db/tenant-outbox.repo';
import { messaging } from '../../integrations/messaging';
import type { RequestMeta } from '../../lib/context';
import { decrypt, randomDigits, randomToken, safeEqual, sha256 } from '../../lib/crypto';
import { AppError } from '../../lib/errors';
import { signAccessToken, type UserClaims } from '../../lib/jwt';
import { logger, maskPhone } from '../../lib/logger';
import { burnPasswordTime, hashPassword, verifyPassword } from '../../lib/password';
import { verifyTotp } from '../../lib/totp';
import { audit } from '../platform/audit.repo';
import { entitlements } from '../platform/entitlements.repo';
import { tenantLookup, USABLE_STATUSES, type TenantInfo } from '../platform/tenant-lookup.repo';
import { userContextRepo } from '../platform/user-context.repo';
import { staffService } from '../staff/staff.service';
import { findInvitee } from './invitee';
import { authRepo, type MembershipRef, type SessionRow } from './auth.repo';

const OTP_TTL_SECONDS = 300;
const OTP_MAX_PER_10_MIN = 3;
const OTP_MAX_ATTEMPTS = 5;

export interface IssuedSession {
  tokens: AuthTokens & { refreshToken: string };
  tenants: TenantRef[];
  selectedTenantId: string | null;
}

// ───────────────────────── helpers ─────────────────────────

async function tenantRefs(db: Db, memberships: MembershipRef[]): Promise<TenantRef[]> {
  const active = memberships.filter((m) => m.status === 'ACTIVE');
  if (!active.length) return [];
  const tenants = await authRepo.tenantsByIds(db, [...new Set(active.map((m) => m.tenantId))]);
  return active
    .map((m) => {
      const t = tenants.find((x) => x.id === m.tenantId);
      return t && USABLE_STATUSES.includes(t.status as never)
        ? ({ tenantId: t.id, slug: t.slug, name: t.name, kind: m.kind, status: t.status } as TenantRef)
        : null;
    })
    .filter((x): x is TenantRef => x !== null);
}

function accessFor(
  identityId: string,
  sessionId: string,
  membership: MembershipRef | null,
  portal: 'STAFF' | 'MEMBER',
  imp?: string,
): string {
  const claims: UserClaims = { typ: 'user', sub: identityId, sid: sessionId, portal };
  if (membership) Object.assign(claims, { tid: membership.tenantId, uid: membership.userId, knd: membership.kind });
  if (imp) claims.imp = imp;
  return signAccessToken(claims);
}

async function issueIdentitySession(
  db: Db,
  identityId: string,
  membership: MembershipRef | null,
  meta: RequestMeta,
  familyId: string | null = null,
) {
  const refreshToken = randomToken();
  const portal = membership?.kind ?? 'MEMBER';
  const session = await authRepo.createSession(db.control ?? db, {
    subjectType: 'IDENTITY',
    portal,
    subjectId: identityId,
    familyId,
    tokenHash: sha256(refreshToken),
    tenantId: membership?.tenantId ?? null,
    ttlDays: config.REFRESH_TOKEN_TTL_DAYS,
    userAgent: meta.userAgent,
    ip: meta.ip,
  });
  return {
    accessToken: accessFor(identityId, session.id, membership, portal),
    refreshToken,
    expiresIn: config.ACCESS_TOKEN_TTL_SECONDS,
  };
}

function assertNotLocked(row: { lockedUntil: Date | null; status?: string }) {
  if (row.lockedUntil && row.lockedUntil > new Date())
    throw new AppError('ACCOUNT_LOCKED', 'Too many failed attempts. Try again later.');
  if (row.status && row.status !== 'ACTIVE') throw new AppError('ACCOUNT_LOCKED', 'This account is disabled');
}

async function invitedIdentity(
  db: Db,
  inv: { email: string; phone: string | null; fullName: string; roleKey: string },
  input: { fullName?: string | undefined; password: string },
) {
  const fullName = input.fullName ?? inv.fullName;
  const identity = await findInvitee(db, inv);
  if (!identity) {
    return authRepo.createIdentity(db, {
      email: inv.email,
      phone: inv.phone,
      fullName,
      passwordHash: await hashPassword(input.password),
      phoneVerified: Boolean(inv.phone),
    });
  }
  if (identity.passwordHash) {
    if (!(await verifyPassword(identity.passwordHash, input.password))) {
      throw new AppError('INVALID_CREDENTIALS', 'You already have a GymOS account – enter your existing password');
    }
    if (identity.phone || !inv.phone) return identity;
    await authRepo.addPhone(db, identity.id, inv.phone);
  } else {
    await authRepo.completeIdentity(db, identity.id, {
      email: inv.email,
      passwordHash: await hashPassword(input.password),
      fullName,
      phone: inv.phone,
    });
  }
  return { ...identity, phone: identity.phone ?? inv.phone };
}

// ───────────────────────── service ─────────────────────────

export const authService = {
  /** Send a 6-digit login code by WhatsApp. Returns the code only when DEV_EXPOSE_OTP=true. */
  async requestOtp(phone: string, meta: RequestMeta): Promise<{ sent: true; devCode?: string }> {
    if (config.isProd && !config.WHATSAPP_ACCESS_TOKEN) {
      throw new AppError('SERVICE_UNAVAILABLE', 'WhatsApp sign-in is not configured yet.');
    }
    const code = randomDigits(6);
    await withPlatform(async (db) => {
      if ((await authRepo.countRecentOtps(db, phone, 10)) >= OTP_MAX_PER_10_MIN) {
        throw new AppError('RATE_LIMITED', 'Too many codes requested. Please wait 10 minutes.');
      }
      await authRepo.insertOtp(db, phone, sha256(`${phone}:${code}`), OTP_TTL_SECONDS, meta.ip);
    });
    // External call AFTER commit (rule 8).
    try {
      await messaging.send({ channel: 'WHATSAPP', to: phone, templateKey: 'otp', vars: { code } });
    } catch {
      logger.warn({ to: maskPhone(phone) }, 'OTP delivery request failed');
      if (!config.DEV_EXPOSE_OTP)
        throw new AppError('INTERNAL_ERROR', 'Could not send the sign-in code. Try again later.');
    }
    return config.DEV_EXPOSE_OTP ? { sent: true, devCode: code } : { sent: true };
  },

  /** Verify OTP → identity (created on first login) → session. Auto-selects the tenant if there is exactly one. */
  async verifyOtp(phone: string, code: string, meta: RequestMeta): Promise<IssuedSession> {
    // Attempt counting must persist even when the code is wrong, so it runs in its own transaction.
    const otpOk = await withPlatform(async (db) => {
      const otp = await authRepo.latestOtp(db, phone);
      if (!otp) return 'INVALID' as const;
      if (otp.expired || otp.attempts >= OTP_MAX_ATTEMPTS) return 'EXPIRED' as const;
      if (!safeEqual(otp.codeHash, sha256(`${phone}:${code}`))) {
        await authRepo.bumpOtpAttempts(db, otp.id);
        return 'INVALID' as const;
      }
      await authRepo.consumeOtp(db, otp.id);
      return 'OK' as const;
    });
    if (otpOk === 'EXPIRED') throw new AppError('OTP_EXPIRED', 'This code has expired. Request a new one.');
    if (otpOk === 'INVALID') throw new AppError('OTP_INVALID', 'Incorrect code');

    return withPlatform(async (db) => {
      let identity = await authRepo.findIdentityByPhone(db, phone);
      if (!identity) identity = await authRepo.createIdentity(db, { phone, fullName: 'Member', phoneVerified: true });
      else await authRepo.markPhoneVerified(db, identity.id);
      assertNotLocked({ lockedUntil: null, status: identity.status });

      const memberships = (await authRepo.identityMemberships(db, identity.id)).filter(
        (membership) => membership.kind === 'MEMBER',
      );
      const tenants = await tenantRefs(db, memberships);
      const only =
        tenants.length === 1
          ? (memberships.find((m) => m.tenantId === tenants[0]!.tenantId && m.status === 'ACTIVE') ?? null)
          : null;
      const tokens = await issueIdentitySession(db, identity.id, only, meta);
      return { tokens, tenants, selectedTenantId: only?.tenantId ?? null };
    });
  },

  /** Staff login on a gym domain. */
  async loginStaff(
    email: string,
    password: string,
    hostTenant: TenantInfo | null | undefined,
    meta: RequestMeta,
  ): Promise<IssuedSession> {
    if (!hostTenant) throw new AppError('NOT_FOUND', 'Gym not found. Check the address.');
    const identity = await (email.startsWith('+')
      ? authRepo.findIdentityByPhone(platformDb(), email)
      : authRepo.findIdentityByEmail(platformDb(), email));
    if (!identity) {
      await burnPasswordTime(password);
      throw new AppError('INVALID_CREDENTIALS', 'Incorrect mobile number or password');
    }
    assertNotLocked(identity);
    if (!(await verifyPassword(identity.passwordHash, password))) {
      await withPlatform((db) => authRepo.recordFailedLogin(db, identity.id, 10, 15));
      throw new AppError('INVALID_CREDENTIALS', 'Incorrect mobile number or password');
    }
    return withPlatform(async (db) => {
      await authRepo.resetFailedLogins(db, identity.id);
      const memberships = await authRepo.identityMemberships(db, identity.id);
      const staff = memberships.find(
        (m) => m.tenantId === hostTenant.id && m.kind === 'STAFF' && m.status === 'ACTIVE',
      );
      if (!staff) throw new AppError('NOT_A_MEMBER_OF_TENANT', `You are not a staff member of ${hostTenant.name}`);
      if (!USABLE_STATUSES.includes(hostTenant.status)) throw new AppError('FORBIDDEN', 'This gym is not available');
      await authRepo.recordOwnerLogin(db, hostTenant.id, identity.id);
      const tokens = await issueIdentitySession(db, identity.id, staff, meta);
      return { tokens, tenants: await tenantRefs(db, memberships), selectedTenantId: hostTenant.id };
    });
  },

  /** Rotate a refresh token. Reusing an old token revokes the whole session family (theft detection). */
  async refresh(
    refreshToken: string,
    meta: RequestMeta,
    portal: SessionRow['portal'],
    hostTenantId?: string,
  ): Promise<AuthTokens & { refreshToken: string }> {
    const transaction = portal === 'VENDOR' ? withVendor : withPlatform;
    const result = await transaction(async (db) => {
      const session = await authRepo.findSessionByHash(db, sha256(refreshToken));
      if (
        !session ||
        session.revokedAt ||
        session.portal !== portal ||
        (portal === 'STAFF' && session.tenantId !== hostTenantId)
      ) {
        throw new AppError('UNAUTHENTICATED', 'Session ended. Please sign in again.');
      }
      if (session.rotatedAt) {
        await authRepo.revokeFamily(db, session.familyId);
        logger.warn({ familyId: session.familyId }, 'refresh token reuse detected');
        return null;
      }
      if (session.expiresAt < new Date())
        throw new AppError('UNAUTHENTICATED', 'Session expired. Please sign in again.');
      await authRepo.markRotated(db, session.id);

      const newRefresh = randomToken();
      const next = await authRepo.createSession(db, {
        subjectType: session.subjectType,
        portal,
        subjectId: session.subjectId,
        familyId: session.familyId,
        tokenHash: sha256(newRefresh),
        tenantId: session.tenantId,
        ttlDays: portal === 'VENDOR' ? 1 : config.REFRESH_TOKEN_TTL_DAYS,
        userAgent: meta.userAgent,
        ip: meta.ip,
      });

      if (portal === 'VENDOR') {
        const admin = await userContextRepo.loadVendorAdmin(session.subjectId);
        if (!admin || admin.status !== 'ACTIVE') throw new AppError('UNAUTHENTICATED', 'Please sign in again.');
        return {
          accessToken: signAccessToken({ typ: 'vendor', sub: admin.id, sid: next.id }),
          refreshToken: newRefresh,
          expiresIn: config.ACCESS_TOKEN_TTL_SECONDS,
        };
      }

      let membership: MembershipRef | null = null;
      if (session.tenantId) {
        const all = await authRepo.identityMemberships(db, session.subjectId);
        membership =
          all.find((m) => m.tenantId === session.tenantId && m.status === 'ACTIVE' && m.kind === portal) ?? null;
      }
      if (portal === 'STAFF' && !membership) throw new AppError('UNAUTHENTICATED', 'Please sign in again.');
      return {
        accessToken: accessFor(session.subjectId, next.id, membership, portal),
        refreshToken: newRefresh,
        expiresIn: config.ACCESS_TOKEN_TTL_SECONDS,
      };
    });
    if (!result) throw new AppError('UNAUTHENTICATED', 'Session ended. Please sign in again.');
    return result;
  },

  async logout(refreshToken: string | undefined, portal: SessionRow['portal'], hostTenantId?: string): Promise<void> {
    if (!refreshToken) return;
    const transaction = portal === 'VENDOR' ? withVendor : withPlatform;
    await transaction(async (db) => {
      const session = await authRepo.findSessionByHash(db, sha256(refreshToken));
      if (session?.portal === portal && (portal !== 'STAFF' || session.tenantId === hostTenantId))
        await authRepo.revokeFamily(db, session.familyId);
    });
  },

  /** Mobile gym switcher: choose a tenant this identity belongs to. */
  async switchTenant(claims: UserClaims, tenantId: string, kind: 'STAFF' | 'MEMBER' | undefined): Promise<AuthTokens> {
    if (claims.portal !== 'MEMBER' || kind === 'STAFF')
      throw new AppError('FORBIDDEN', 'Use the gym staff portal to sign in as staff');
    return withPlatform(async (db) => {
      const session = await authRepo.sessionById(db, claims.sid);
      if (!session || session.revokedAt) throw new AppError('UNAUTHENTICATED', 'Please sign in again.');
      const all = await authRepo.identityMemberships(db, claims.sub);
      const membership = all.find((m) => m.tenantId === tenantId && m.status === 'ACTIVE' && m.kind === 'MEMBER');
      if (!membership) throw new AppError('NOT_A_MEMBER_OF_TENANT', 'You are not a member of this gym');
      const tenant = await tenantLookup.byId(tenantId);
      if (!tenant || !USABLE_STATUSES.includes(tenant.status))
        throw new AppError('FORBIDDEN', 'This gym is not available');
      await authRepo.setSessionTenant(db, session.familyId, tenantId);
      return {
        accessToken: accessFor(claims.sub, claims.sid, membership, 'MEMBER'),
        expiresIn: config.ACCESS_TOKEN_TTL_SECONDS,
      };
    });
  },

  async me(claims: UserClaims): Promise<MeResponse> {
    const db = platformDb();
    const identity = await authRepo.findIdentityById(db, claims.sub);
    if (!identity) throw new AppError('UNAUTHENTICATED', 'Please sign in');
    const memberships = (await authRepo.identityMemberships(db, identity.id)).filter(
      (membership) => membership.kind === claims.portal,
    );
    const tenants = await tenantRefs(db, memberships);

    let tenant: MeResponse['tenant'] = null;
    let user: MeResponse['user'] = null;
    let permissions: MeResponse['permissions'] = [];
    let modules = {} as MeResponse['modules'];
    if (claims.tid && claims.uid) {
      const t = await tenantLookup.byId(claims.tid);
      const u = t ? await userContextRepo.loadTenantUser(t.id, claims.uid) : null;
      if (t && u && u.status === 'ACTIVE') {
        tenant = { id: t.id, slug: t.slug, name: t.name, status: t.status, timezone: t.timezone, gymCode: t.gymCode };
        user = { id: u.id, kind: u.kind, roleKey: u.roleKey, allBranches: u.allBranches, branchIds: u.branchIds };
        permissions = u.permissions;
        modules = await entitlements.modules(t.id);
      }
    }
    return {
      identity: { id: identity.id, fullName: identity.fullName, phone: identity.phone, email: identity.email },
      tenant,
      user,
      permissions,
      modules,
      tenants,
    };
  },

  // ───────────── invitations ─────────────

  async previewInvitation(token: string, hostTenantId?: string) {
    const inv = await authRepo.findInvitationByHash(platformDb(), sha256(token));
    if (!inv || inv.revokedAt || inv.consumedAt)
      throw new AppError('INVITATION_INVALID', 'This invitation link is not valid');
    if (!hostTenantId || inv.tenantId !== hostTenantId)
      throw new AppError('INVITATION_INVALID', 'This invitation belongs to another gym');
    if (inv.expiresAt < new Date())
      throw new AppError('INVITATION_EXPIRED', 'This invitation has expired. Ask for a new one.');
    const tenant = await tenantLookup.byId(inv.tenantId);
    const existing = await findInvitee(platformDb(), inv);
    const mobile = existing?.phone ?? inv.phone;
    return {
      gymName: tenant?.name ?? '',
      gymSlug: tenant?.slug ?? '',
      email: inv.email.replace(/^(.{2}).*(@.*)$/, '$1***$2'),
      mobile: mobile ? mobile.slice(-4).padStart(10, '•') : null,
      fullName: inv.fullName,
      role: ROLE_LABELS[inv.roleKey as SystemRole] ?? inv.roleKey,
      hasAccount: !!existing?.passwordHash,
    };
  },

  /** Accept and sign in straight away. */
  acceptInvitation(
    token: string,
    input: { fullName: string; password: string },
    meta: RequestMeta,
    hostTenantId?: string,
  ): Promise<IssuedSession> {
    return this.redeemInvitation(token, input, meta, hostTenantId, async (db, identity, membership) => {
      const control = db.control ?? db;
      const tokens = await issueIdentitySession(db, identity.id, membership, meta);
      const memberships = await authRepo.identityMemberships(control, identity.id);
      return { tokens, tenants: await tenantRefs(control, memberships), selectedTenantId: membership.tenantId };
    });
  },

  /** Accept from the staff website: no session, the person signs in next with this mobile number. */
  setInvitedPassword(
    token: string,
    input: { fullName?: string | undefined; password: string },
    meta: RequestMeta,
    hostTenantId: string,
  ) {
    return this.redeemInvitation(token, input, meta, hostTenantId, async (_db, identity) => ({
      passwordSet: true,
      mobile: identity.phone,
    }));
  },

  async redeemInvitation<T>(
    token: string,
    input: { fullName?: string | undefined; password: string },
    meta: RequestMeta,
    hostTenantId: string | undefined,
    finish: (db: Db, identity: { id: string; phone: string | null }, membership: MembershipRef) => Promise<T>,
  ): Promise<T> {
    const hash = sha256(token);
    const peek = await authRepo.findInvitationByHash(platformDb(), hash);
    if (!peek || !hostTenantId || peek.tenantId !== hostTenantId)
      throw new AppError('INVITATION_INVALID', 'This invitation link is not valid');

    return withTenant(peek.tenantId, async (db) => {
      const control = db.control ?? db;
      await authRepo.lockInvitationTenant(control, peek.tenantId);
      const inv = await authRepo.findInvitationByHash(control, hash, true);
      if (!inv || inv.revokedAt || inv.consumedAt)
        throw new AppError('INVITATION_INVALID', 'This invitation link has already been used');
      if (inv.expiresAt < new Date())
        throw new AppError('INVITATION_EXPIRED', 'This invitation has expired. Ask for a new one.');
      const tenant = await tenantLookup.byId(inv.tenantId);
      if (!tenant || !USABLE_STATUSES.includes(tenant.status))
        throw new AppError('FORBIDDEN', 'This gym is not available');

      // A dedicated user can safely be retried against the same durable identity after a control-plane failure.
      const identity = db.control
        ? await withPlatform((identityDb) => invitedIdentity(identityDb, inv, input))
        : await invitedIdentity(db, inv, input);

      const user = await staffService.createFromInvitation(db, inv.tenantId, {
        identityId: identity.id,
        roleKey: inv.roleKey,
        branchIds: inv.branchIds,
        allBranches: inv.allBranches,
      });
      if (inv.roleKey === 'OWNER') await authRepo.setTenantOwner(control, inv.tenantId, identity.id);
      await authRepo.consumeInvitation(control, inv.id);
      await audit(
        db,
        { type: 'USER', id: user.id, ip: meta.ip, requestId: meta.requestId },
        {
          tenantId: inv.tenantId,
          action: 'invitation.accept',
          entityType: 'user',
          entityId: user.id,
          after: { roleKey: inv.roleKey },
        },
      );

      const membership: MembershipRef = { tenantId: inv.tenantId, userId: user.id, kind: 'STAFF', status: 'ACTIVE' };
      await this.publishMembership(db, identity.id, membership);
      return finish(db, identity, membership);
    });
  },

  async publishMembership(db: Db, identityId: string, membership: MembershipRef) {
    if (!db.control) return;
    await tenantOutboxRepo.identity(db.control, membership.tenantId, {
      ...membership,
      identityId,
      changedAt: new Date().toISOString(),
    });
  },

  // ───────────── vendor ─────────────

  async vendorLogin(email: string, password: string, totp: string | undefined, meta: RequestMeta) {
    const admin = await authRepo.findVendorByEmail(vendorDb(), email);
    if (!admin) {
      await burnPasswordTime(password);
      throw new AppError('INVALID_CREDENTIALS', 'Incorrect email or password');
    }
    assertNotLocked({ lockedUntil: admin.lockedUntil, status: admin.status });
    if (!(await verifyPassword(admin.passwordHash, password))) {
      await withVendor((db) => authRepo.vendorFailedLogin(db, admin.id));
      throw new AppError('INVALID_CREDENTIALS', 'Incorrect email or password');
    }
    if (admin.mfaSecretEnc) {
      if (!totp) throw new AppError('MFA_REQUIRED', 'Enter the 6-digit code from your authenticator app');
      if (!verifyTotp(decrypt(admin.mfaSecretEnc), totp)) {
        await withVendor((db) => authRepo.vendorFailedLogin(db, admin.id));
        throw new AppError('INVALID_MFA_CODE', 'Incorrect authenticator code');
      }
    } else if (config.isProd) {
      throw new AppError('MFA_REQUIRED', 'MFA must be set up for vendor accounts. Run vendor:create-admin again.');
    }
    return withVendor(async (db) => {
      await authRepo.vendorResetFailed(db, admin.id);
      const refreshToken = randomToken();
      const session = await authRepo.createSession(db, {
        subjectType: 'VENDOR',
        portal: 'VENDOR',
        subjectId: admin.id,
        familyId: null,
        tokenHash: sha256(refreshToken),
        tenantId: null,
        ttlDays: 1, // vendor sessions are short-lived
        userAgent: meta.userAgent,
        ip: meta.ip,
      });
      await audit(
        db,
        { type: 'VENDOR', id: admin.id, ip: meta.ip, requestId: meta.requestId },
        { tenantId: null, action: 'vendor.login' },
      );
      return {
        accessToken: signAccessToken({ typ: 'vendor', sub: admin.id, sid: session.id }),
        refreshToken,
        expiresIn: config.ACCESS_TOKEN_TTL_SECONDS,
        admin: { id: admin.id, email: admin.email, fullName: admin.fullName, role: admin.role },
      };
    });
  },

  /** Used by member enrollment: give the identity a real name once. */
  async setIdentityNameIfPlaceholder(db: Db, identityId: string, fullName: string) {
    const identity = await authRepo.findIdentityById(db, identityId);
    if (identity && identity.fullName === 'Member') await authRepo.updateName(db, identityId, fullName);
  },

  findIdentity: (db: Db, id: string) => authRepo.findIdentityById(db, id),

  /** Issue tokens for an identity inside an existing transaction (enrollment). */
  issueSessionFor: issueIdentitySession,
  tenantRefs,
};
