import { config } from '../../config';
import { platformDb, withPlatform } from '../../db/sql';
import { messaging } from '../../integrations/messaging';
import type { TenantCtx } from '../../lib/context';
import { randomToken, sha256 } from '../../lib/crypto';
import { AppError, notFound } from '../../lib/errors';
import { logger } from '../../lib/logger';
import { hashPassword, verifyPassword } from '../../lib/password';
import { audit } from '../platform/audit.repo';
import type { TenantInfo } from '../platform/tenant-lookup.repo';
import { authRepo } from './auth.repo';
import { staffAccountRepo as repo } from './staff-account.repo';

const invalid = () => new AppError('INVITATION_INVALID', 'This reset link is invalid or has expired');

export const staffAccountService = {
  async forgot(tenant: TenantInfo, hostname: string, login: string) {
    const db = platformDb();
    const account = await (login.startsWith('+')
      ? authRepo.findIdentityByPhone(db, login)
      : authRepo.findIdentityByEmail(db, login));
    if (!account?.phone || !account.phoneVerifiedAt || account.status !== 'ACTIVE') return { requested: true };
    const memberships = await authRepo.identityMemberships(db, account.id);
    if (!memberships.some((item) => item.kind === 'STAFF' && item.tenantId === tenant.id && item.status === 'ACTIVE'))
      return { requested: true };
    const token = randomToken();
    await withPlatform(async (db) => {
      await repo.lockIdentity(db, account.id);
      await repo.cancelPending(db, tenant.id, account.id);
      await repo.issue(db, tenant.id, account.id, sha256(token));
    });
    const link = new URL(config.tenantWebUrl(tenant.slug));
    if (link.hostname !== hostname) {
      link.hostname = hostname;
      link.protocol = 'https:';
      link.port = '';
    }
    link.pathname = '/admin/reset-password';
    link.hash = new URLSearchParams({ reset: token }).toString();
    try {
      await messaging.send({
        channel: 'WHATSAPP',
        to: account.phone,
        templateKey: 'password_reset',
        vars: { link: link.toString() },
      });
    } catch {
      logger.warn({ tenantId: tenant.id }, 'staff reset WhatsApp message could not be sent');
    }
    return { requested: true };
  },
  async reset(tenantId: string, token: string, password: string) {
    const hash = sha256(token);
    const reset = await repo.valid(platformDb(), tenantId, hash);
    if (!reset) throw invalid();
    const passwordHash = await hashPassword(password);
    return withPlatform(async (db) => {
      await repo.lockIdentity(db, reset.identityId);
      if (!(await repo.claim(db, tenantId, hash))) throw invalid();
      await repo.setPassword(db, reset.identityId, passwordHash);
      await repo.revokeIdentitySessions(db, reset.identityId);
      await audit(db, { type: 'SYSTEM', id: null }, { tenantId, action: 'staff.password.reset' });
      return { changed: true };
    });
  },
  async change(ctx: TenantCtx, currentPassword: string, password: string) {
    const passwordHash = await hashPassword(password);
    return withPlatform(async (db) => {
      const account = await repo.lockIdentity(db, ctx.identityId);
      if (!(await verifyPassword(account.passwordHash, currentPassword)))
        throw new AppError('INVALID_CREDENTIALS', 'Current password is incorrect');
      await repo.setPassword(db, ctx.identityId, passwordHash);
      await repo.revokeIdentitySessions(db, ctx.identityId);
      await repo.cancelPending(db, ctx.tenantId, ctx.identityId);
      await audit(db, ctx.actor, { tenantId: ctx.tenantId, action: 'staff.password.change' });
      return { changed: true };
    });
  },
  sessions: (ctx: TenantCtx) => repo.listSessions(platformDb(), ctx.tenantId, ctx.identityId),
  revoke(ctx: TenantCtx, sessionId: string) {
    return withPlatform(async (db) => {
      const session = await repo.sessionFamily(db, ctx.tenantId, ctx.identityId, sessionId);
      if (!session) throw notFound('Session');
      await authRepo.revokeFamily(db, session.familyId);
      await audit(db, ctx.actor, { tenantId: ctx.tenantId, action: 'staff.session.revoke' });
      return { revoked: true };
    });
  },
};
