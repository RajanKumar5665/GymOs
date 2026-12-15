import { DEFAULT_ROLE_PERMISSIONS, ROLE_LABELS, SYSTEM_ROLES, type SystemRole } from '@gymos/shared';
import { config } from '../../config';
import { withTenant, type Db } from '../../db/sql';
import { messaging } from '../../integrations/messaging';
import type { TenantCtx } from '../../lib/context';
import { randomToken, sha256 } from '../../lib/crypto';
import { AppError, notFound } from '../../lib/errors';
import { logger } from '../../lib/logger';
import { invalidateUserContext } from '../../middleware/auth';
import { audit, type AuditActor } from '../platform/audit.repo';
import { entitlements } from '../platform/entitlements.repo';
import { tenantLookup } from '../platform/tenant-lookup.repo';
import { staffRepo } from './staff.repo';

const INVITE_TTL_HOURS = 72;

export interface InvitationToSend {
  phone?: string | null | undefined;
  name: string;
  roleKey: string;
  tenantSlug: string;
  tenantHostname?: string;
  tenantName: string;
  token: string;
}

export function invitationUrl(slug: string, token: string) {
  return `${config.tenantWebUrl(slug)}/invite/${token}`;
}

function tenantInvitationUrl(slug: string, hostname: string, token: string) {
  const url = new URL(config.tenantWebUrl(slug));
  if (url.hostname !== hostname) {
    url.protocol = 'https:';
    url.hostname = hostname;
    url.port = '';
  }
  url.pathname = '/admin/reset-password';
  url.hash = new URLSearchParams({ token }).toString();
  return url.toString();
}

export const staffService = {
  /** Seed default system roles + permissions for a tenant (provisioning). Idempotent. */
  async seedSystemRoles(db: Db, tenantId: string) {
    for (const key of SYSTEM_ROLES) {
      const role = await staffRepo.upsertRole(db, tenantId, key, ROLE_LABELS[key], true);
      await staffRepo.grantPermissions(db, tenantId, role.id, DEFAULT_ROLE_PERMISSIONS[key]);
    }
  },

  /**
   * Create an owner/staff invitation inside the caller's transaction.
   * Returns the raw token; the caller MUST call sendInvitation() after commit.
   */
  async createInvitation(
    db: Db,
    tenantId: string,
    input: {
      email: string;
      fullName: string;
      phone?: string | null;
      roleKey: string;
      branchIds?: string[];
      allBranches?: boolean;
    },
    invitedBy: { type: 'VENDOR' | 'USER' | 'SYSTEM'; id: string | null },
  ) {
    if (config.isProd && !config.WHATSAPP_ACCESS_TOKEN)
      throw new AppError('SERVICE_UNAVAILABLE', 'Configure WhatsApp before sending invitations.');
    const token = randomToken();
    await staffRepo.revokePendingInvitations(db, tenantId, input.email);
    const inv = await staffRepo.insertInvitation(db, {
      tenantId,
      email: input.email,
      fullName: input.fullName,
      phone: input.phone ?? null,
      roleKey: input.roleKey,
      branchIds: input.branchIds ?? [],
      allBranches: input.allBranches ?? input.roleKey === 'OWNER',
      tokenHash: sha256(token),
      ttlHours: INVITE_TTL_HOURS,
      invitedByType: invitedBy.type,
      invitedBy: invitedBy.id,
    });
    return { id: inv.id, token, expiresAt: inv.expiresAt };
  },

  async sendInvitation(
    inv: InvitationToSend,
  ): Promise<{ url: string; delivery: 'ACCEPTED' | 'FAILED' | 'DEVELOPMENT' }> {
    const link = inv.tenantHostname
      ? tenantInvitationUrl(inv.tenantSlug, inv.tenantHostname, inv.token)
      : invitationUrl(inv.tenantSlug, inv.token);
    try {
      await messaging.send({
        channel: 'WHATSAPP',
        to: inv.phone ?? '',
        templateKey: 'invitation',
        vars: {
          name: inv.name,
          gymName: inv.tenantName,
          role: ROLE_LABELS[inv.roleKey as SystemRole] ?? inv.roleKey,
          link,
        },
      });
    } catch {
      logger.warn('invitation WhatsApp request failed');
      return { url: link, delivery: 'FAILED' };
    }
    return {
      url: link,
      delivery: config.isProd || (!config.isTest && config.WHATSAPP_ACCESS_TOKEN) ? 'ACCEPTED' : 'DEVELOPMENT',
    };
  },

  /** Called by auth when an invitation is accepted. */
  async createFromInvitation(
    db: Db,
    tenantId: string,
    input: { identityId: string; roleKey: string; branchIds: string[]; allBranches: boolean },
  ) {
    const role = await staffRepo.roleByKey(db, tenantId, input.roleKey);
    if (!role) throw new AppError('INVITATION_INVALID', 'The role on this invitation no longer exists');
    const existing = await staffRepo.findUser(db, tenantId, input.identityId, 'STAFF');
    let userId: string;
    if (existing) {
      await staffRepo.reactivateStaff(db, tenantId, existing.id, role.id, input.allBranches);
      userId = existing.id;
    } else {
      userId = (
        await staffRepo.insertUser(db, tenantId, {
          identityId: input.identityId,
          kind: 'STAFF',
          roleId: role.id,
          allBranches: input.allBranches,
        })
      ).id;
    }
    await staffRepo.setBranches(db, tenantId, userId, input.branchIds);
    invalidateUserContext(tenantId);
    return { id: userId };
  },

  /** gym.users row for a member identity (mobile app). Idempotent. */
  async ensureMemberUser(db: Db, tenantId: string, identityId: string): Promise<{ id: string }> {
    const existing = await staffRepo.findUser(db, tenantId, identityId, 'MEMBER');
    if (existing) {
      if (existing.status !== 'ACTIVE') throw new AppError('FORBIDDEN', 'Your access to this gym has been removed');
      return { id: existing.id };
    }
    return staffRepo.insertUser(db, tenantId, { identityId, kind: 'MEMBER', roleId: null, allBranches: false });
  },

  list(ctx: TenantCtx) {
    return withTenant(ctx, async (db) => ({
      staff: await staffRepo.listStaff(db, ctx.tenantId),
      invitations: await staffRepo.listPendingInvitations(db, ctx.tenantId),
      roles: await staffRepo.listRoles(db, ctx.tenantId),
    }));
  },

  async invite(
    ctx: TenantCtx,
    input: {
      fullName: string;
      email: string;
      phone?: string;
      roleKey: string;
      branchIds: string[];
      allBranches: boolean;
    },
  ) {
    if (config.isProd && !input.phone) throw new AppError('VALIDATION_FAILED', 'A WhatsApp number is required');
    if (!input.allBranches && input.branchIds.length === 0)
      throw new AppError('VALIDATION_FAILED', 'Pick at least one branch or give access to all branches');
    const inv = await withTenant(ctx, async (db) => {
      await entitlements.assertLimit(ctx.tenantId, 'max_staff', await staffRepo.countActiveStaff(db, ctx.tenantId));
      const created = await this.createInvitation(db, ctx.tenantId, input, { type: 'USER', id: ctx.userId });
      await audit(db, ctx.actor, {
        tenantId: ctx.tenantId,
        action: 'staff.invite',
        entityType: 'invitation',
        entityId: created.id,
        after: { email: input.email, roleKey: input.roleKey },
      });
      return created;
    });
    const tenant = await tenantLookup.byId(ctx.tenantId);
    const domain = await tenantLookup.primaryDomain(ctx.tenantId);
    const link = await this.sendInvitation({
      phone: input.phone,
      name: input.fullName,
      roleKey: input.roleKey,
      tenantSlug: ctx.tenantSlug,
      tenantName: tenant?.name ?? ctx.tenantName,
      token: inv.token,
      tenantHostname: tenant?.lifecycle ? domain?.hostname : undefined,
    });
    return {
      id: inv.id,
      expiresAt: inv.expiresAt,
      delivery: link.delivery,
      ...(config.DEV_EXPOSE_OTP ? { devInviteUrl: link.url } : {}),
    };
  },

  async setStatus(ctx: TenantCtx, userId: string, status: 'ACTIVE' | 'DISABLED') {
    return withTenant(ctx, async (db) => {
      const staff = await staffRepo.getStaff(db, ctx.tenantId, userId);
      if (!staff) throw notFound('Staff member');
      if (staff.roleKey === 'OWNER') throw new AppError('FORBIDDEN', 'The owner cannot be disabled');
      if (userId === ctx.userId) throw new AppError('FORBIDDEN', 'You cannot disable yourself');
      if (status === 'ACTIVE' && staff.status !== 'ACTIVE') {
        await entitlements.assertLimit(ctx.tenantId, 'max_staff', await staffRepo.countActiveStaff(db, ctx.tenantId));
      }
      await staffRepo.setStatus(db, ctx.tenantId, userId, status);
      await audit(db, ctx.actor, {
        tenantId: ctx.tenantId,
        action: status === 'DISABLED' ? 'staff.disable' : 'staff.enable',
        entityType: 'user',
        entityId: userId,
      });
      invalidateUserContext(ctx.tenantId);
      return { ...staff, status };
    });
  },
};
