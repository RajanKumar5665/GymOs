/**
 * Plain context objects passed from controllers to services (services never see req/res).
 */
import type { Request } from 'express';
import type { Permission } from '@gymos/shared';
import type { AuditActor } from '../modules/platform/audit.repo';

export interface TenantCtx {
  tenantId: string;
  timezone: string;
  tenantName: string;
  tenantSlug: string;
  userId: string;
  identityId: string;
  kind: 'STAFF' | 'MEMBER';
  memberId: string | null;
  permissions: readonly Permission[];
  roleKey?: string | null;
  allBranches: boolean;
  branchIds: readonly string[];
  actor: AuditActor;
}

export function tenantCtx(req: Request): TenantCtx {
  const { tenant, user, auth } = req;
  if (!tenant || !user || !auth || auth.typ !== 'user')
    throw new Error('tenantCtx() requires requireStaff/requireMember');
  return {
    tenantId: tenant.id,
    timezone: tenant.timezone,
    tenantName: tenant.name,
    tenantSlug: tenant.slug,
    userId: user.id,
    identityId: user.identityId,
    kind: user.kind,
    memberId: user.memberId,
    permissions: user.permissions,
    roleKey: user.roleKey,
    allBranches: user.allBranches || user.permissions.includes('branches.all'),
    branchIds: user.branchIds,
    actor: {
      type: 'USER',
      id: user.id,
      impersonatorId: auth.imp ?? null,
      ip: req.ip ?? null,
      requestId: String(req.id),
    },
  };
}

export interface VendorCtx {
  vendorId: string;
  role: 'SUPER_ADMIN' | 'SUPPORT' | 'FINANCE';
  actor: AuditActor;
}

export function vendorCtx(req: Request): VendorCtx {
  if (!req.vendor) throw new Error('vendorCtx() requires requireVendor');
  return {
    vendorId: req.vendor.id,
    role: req.vendor.role,
    actor: { type: 'VENDOR', id: req.vendor.id, ip: req.ip ?? null, requestId: String(req.id) },
  };
}

export interface RequestMeta {
  ip: string | null;
  userAgent: string | null;
  requestId: string;
}

export function requestMeta(req: Request): RequestMeta {
  return { ip: req.ip ?? null, userAgent: req.headers['user-agent']?.slice(0, 300) ?? null, requestId: String(req.id) };
}

/** Branch filter for list queries: null = all branches. */
export function branchScope(ctx: TenantCtx): string[] | null {
  return ctx.allBranches ? null : [...ctx.branchIds];
}
