/**
 * Authentication & authorization middleware. Every route must carry exactly one *guard*
 * (requireStaff / requireMember / requireIdentity / requireVendor / requireKiosk / publicRoute)
 * — enforced by test/route-guards.test.ts.
 */
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import type { ModuleKey, Permission } from '@gymos/shared';
import { TtlCache } from '../lib/cache';
import { sha256 } from '../lib/crypto';
import { AppError } from '../lib/errors';
import { verifyAccessToken, type UserClaims, type VendorClaims } from '../lib/jwt';
import { entitlements } from '../modules/platform/entitlements.repo';
import { tenantLookup, type TenantInfo } from '../modules/platform/tenant-lookup.repo';
import { userContextRepo, type TenantUserRow } from '../modules/platform/user-context.repo';

export type TenantUser = TenantUserRow;
export interface VendorAdmin {
  id: string;
  email: string;
  fullName: string;
  role: 'SUPER_ADMIN' | 'SUPPORT' | 'FINANCE';
}

export const GUARD = Symbol('gymos.guard');
type Guarded = RequestHandler & { [GUARD]?: string };

function guard(name: string, fn: RequestHandler): RequestHandler {
  (fn as Guarded)[GUARD] = name;
  return fn;
}

const userCache = new TtlCache<TenantUserRow | null>(15_000);

export function invalidateUserContext(tenantId: string) {
  userCache.deletePrefix(`${tenantId}:`);
}
function bearer(req: Request): string {
  const h = req.headers.authorization;
  if (!h?.startsWith('Bearer ')) throw new AppError('UNAUTHENTICATED', 'Please sign in');
  return h.slice(7).trim();
}

async function userClaims(req: Request): Promise<UserClaims> {
  const claims = verifyAccessToken(bearer(req));
  if (claims.typ !== 'user') throw new AppError('UNAUTHENTICATED', 'Please sign in');
  if (!(await userContextRepo.activeSession(claims.sid, claims.sub, claims.portal)))
    throw new AppError('UNAUTHENTICATED', 'Please sign in again');
  req.auth = claims;
  return claims;
}

const READ_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

function assertTenantUsable(req: Request, tenant: TenantInfo) {
  if (tenant.status === 'SUSPENDED') {
    if (!READ_METHODS.has(req.method))
      throw new AppError('TENANT_SUSPENDED', 'This gym account is suspended. Contact GymOS support.');
    return;
  }
  if (!['TRIAL', 'ACTIVE', 'PAST_DUE'].includes(tenant.status))
    throw new AppError('FORBIDDEN', 'This gym is not available');
}

async function loadTenantContext(req: Request, claims: UserClaims, kind: 'STAFF' | 'MEMBER') {
  if (!claims.tid || !claims.uid || claims.knd !== kind)
    throw new AppError('FORBIDDEN', kind === 'STAFF' ? 'Staff access only' : 'Member access only');
  // Gym web: the Host's tenant must match the token's tenant.
  if (req.hostTenant && req.hostTenant.id !== claims.tid)
    throw new AppError('TENANT_MISMATCH', 'This session belongs to a different gym');
  const tenant = await tenantLookup.byId(claims.tid);
  if (!tenant) throw new AppError('UNAUTHENTICATED', 'Please sign in');
  assertTenantUsable(req, tenant);
  const user = await userCache.getOrLoad(`${tenant.id}:${claims.uid}`, () =>
    userContextRepo.loadTenantUser(tenant.id, claims.uid!),
  );
  if (!user || user.status !== 'ACTIVE' || user.kind !== kind || user.identityId !== claims.sub) {
    throw new AppError('FORBIDDEN', 'Your access to this gym has been removed');
  }
  req.tenant = tenant;
  req.user = user;
}

/** Owner / staff of a tenant. */
export const requireStaff = guard('staff', async (req: Request, _res: Response, next: NextFunction) => {
  if (!req.hostTenant) throw new AppError('NOT_FOUND', 'Gym not found. Check the address.');
  const claims = await userClaims(req);
  if (claims.portal !== 'STAFF') throw new AppError('FORBIDDEN', 'Staff access only');
  await loadTenantContext(req, claims, 'STAFF');
  next();
});

/** Member (mobile app) of a tenant. */
export const requireMember = guard('member', async (req: Request, _res: Response, next: NextFunction) => {
  const claims = await userClaims(req);
  if (claims.portal !== 'MEMBER') throw new AppError('FORBIDDEN', 'Member access only');
  await loadTenantContext(req, claims, 'MEMBER');
  next();
});

/** Any signed-in identity, tenant not required (enroll, switch tenant, /auth/me). */
export const requireIdentity = guard('identity', async (req: Request, _res: Response, next: NextFunction) => {
  await userClaims(req);
  next();
});

export const requireMemberIdentity = guard(
  'member-identity',
  async (req: Request, _res: Response, next: NextFunction) => {
    if ((await userClaims(req)).portal !== 'MEMBER') throw new AppError('FORBIDDEN', 'Member access only');
    next();
  },
);

/** Vendor console admins, optionally restricted to roles. */
export function requireVendor(...roles: VendorAdmin['role'][]): RequestHandler {
  return guard('vendor', async (req: Request, _res: Response, next: NextFunction) => {
    if (req.hostTenant) throw new AppError('FORBIDDEN', 'Vendor API is not available on gym domains');
    const claims = verifyAccessToken(bearer(req));
    if (claims.typ !== 'vendor') throw new AppError('UNAUTHENTICATED', 'Please sign in');
    if (!(await userContextRepo.activeSession(claims.sid, claims.sub, 'VENDOR')))
      throw new AppError('UNAUTHENTICATED', 'Please sign in again');
    const admin = await userContextRepo.loadVendorAdmin((claims as VendorClaims).sub);
    if (!admin || admin.status !== 'ACTIVE') throw new AppError('UNAUTHENTICATED', 'Please sign in');
    if (roles.length && !roles.includes(admin.role))
      throw new AppError('PERMISSION_DENIED', 'Your vendor role cannot do this');
    req.auth = claims;
    req.vendor = admin;
    next();
  });
}

/** Paired kiosk device: `Authorization: Kiosk <token>`. */
export const requireKiosk = guard('kiosk', async (req: Request, _res: Response, next: NextFunction) => {
  const h = req.headers.authorization;
  if (!h?.startsWith('Kiosk ')) throw new AppError('UNAUTHENTICATED', 'Kiosk is not paired');
  const hash = sha256(h.slice(6).trim());
  const kiosk = await userContextRepo.findKioskByToken(hash, req.hostTenant?.id);
  if (!kiosk) throw new AppError('UNAUTHENTICATED', 'Kiosk is not paired');
  if (req.hostTenant && req.hostTenant.id !== kiosk.tenantId)
    throw new AppError('TENANT_MISMATCH', 'This kiosk belongs to another gym');
  const tenant = await tenantLookup.byId(kiosk.tenantId);
  if (!tenant) throw new AppError('UNAUTHENTICATED', 'Kiosk is not paired');
  assertTenantUsable(req, tenant);
  req.tenant = tenant;
  req.kiosk = { id: kiosk.kioskId, tenantId: kiosk.tenantId, branchId: kiosk.branchId };
  next();
});

/** Explicitly public endpoint (login, webhooks…). */
export const publicRoute = () => guard('public', (_req: Request, _res: Response, next: NextFunction) => next());

// ─────────────────────── module + permission gates ───────────────────────

export function requireModule(key: ModuleKey): RequestHandler {
  return async (req: Request, _res: Response, next: NextFunction) => {
    if (!req.tenant) throw new Error('requireModule used before a tenant guard');
    const state = (await entitlements.modules(req.tenant.id))[key];
    if (state !== 'ENABLED') {
      throw new AppError(
        'MODULE_DISABLED',
        state === 'COMING_SOON' ? 'This feature is coming soon' : 'This feature is not included in your plan',
        {
          module: key,
          state,
        },
      );
    }
    next();
  };
}

export function requirePermission(...anyOf: Permission[]): RequestHandler {
  return (req: Request, _res: Response, next: NextFunction) => {
    if (!req.user) throw new Error('requirePermission used before requireStaff');
    if (!anyOf.some((p) => req.user!.permissions.includes(p))) {
      throw new AppError('PERMISSION_DENIED', 'You do not have permission to do this', { required: anyOf });
    }
    next();
  };
}
