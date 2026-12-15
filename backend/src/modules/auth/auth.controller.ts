import type { CookieOptions, Request, Response } from 'express';
import type { AuthTokens } from '@gymos/shared';
import { config } from '../../config';
import { requestMeta, tenantCtx } from '../../lib/context';
import { AppError } from '../../lib/errors';
import { ok, p } from '../../lib/http';
import type { UserClaims } from '../../lib/jwt';
import { authService, type IssuedSession } from './auth.service';
import { staffAccountService } from './staff-account.service';

const USER_COOKIE = 'gymos_rt';
const VENDOR_COOKIE = 'gymos_vrt';
const STAFF_COOKIE = 'gymos_srt';
const MEMBER_COOKIE = 'gymos_mrt';

function identityCookie(req: Request) {
  const slug = req.hostTenant?.slug;
  const prefix = slug && config.APP_BASE_DOMAIN.endsWith('.vercel.app') && req.headers.host === slug + '.' + config.APP_BASE_DOMAIN
    ? '/api/g/' + slug : '/api';
  if (req.baseUrl.endsWith('/admin/auth'))
    return { name: STAFF_COOKIE, path: prefix + '/v1/admin/auth', portal: 'STAFF' as const };
  if (req.baseUrl.endsWith('/me/auth'))
    return { name: MEMBER_COOKIE, path: '/api/v1/me/auth', portal: 'MEMBER' as const };
  return {
    name: USER_COOKIE,
    path: prefix + '/v1/auth',
    portal: req.hostTenant && !isMobile(req) ? ('STAFF' as const) : ('MEMBER' as const),
  };
}

function vendorCookiePath(req: Request) {
  return req.baseUrl.endsWith('/platform/auth') ? '/api/v1/platform/auth' : '/api/v1/vendor/auth';
}

/** Mobile sends `X-Client: mobile` and keeps the refresh token in secure storage; web uses an HttpOnly cookie. */
const isMobile = (req: Request) => req.headers['x-client'] === 'mobile';

function cookieOpts(path: string, days: number): CookieOptions {
  return { httpOnly: true, secure: config.isProd, sameSite: 'lax', path, maxAge: days * 86_400_000 };
}

/** Canonical member portal uses the same browser session cookie after enrollment. */
export function memberEnrollmentSession<T extends AuthTokens>(req: Request, res: Response, session: T) {
  if (isMobile(req) || req.baseUrl.endsWith('/member')) return session;
  const { refreshToken, ...rest } = session;
  res.cookie(MEMBER_COOKIE, refreshToken, cookieOpts('/api/v1/me/auth', config.REFRESH_TOKEN_TTL_DAYS));
  return rest;
}

function sendSession(req: Request, res: Response, s: IssuedSession, extra: { passwordSet?: boolean } = {}) {
  const { refreshToken, ...tokens } = s.tokens;
  const cookie = identityCookie(req);
  const native = cookie.portal === 'MEMBER' && isMobile(req);
  if (!native) res.cookie(cookie.name, refreshToken, cookieOpts(cookie.path, config.REFRESH_TOKEN_TTL_DAYS));
  ok(res, { ...extra, ...tokens, ...(native ? { refreshToken } : {}), tenants: s.tenants, selectedTenantId: s.selectedTenantId });
}

function staffHost(req: Request) {
  if (!req.hostTenant) throw new AppError('NOT_FOUND', 'Gym not found. Check the address.');
  return req.hostTenant;
}

export const authController = {
  async requestOtp(req: Request, res: Response) {
    ok(res, await authService.requestOtp(req.body.phone, requestMeta(req)));
  },

  async verifyOtp(req: Request, res: Response) {
    sendSession(req, res, await authService.verifyOtp(req.body.phone, req.body.code, requestMeta(req)));
  },

  async login(req: Request, res: Response) {
    sendSession(
      req,
      res,
      await authService.loginStaff(req.body.email, req.body.password, req.hostTenant, requestMeta(req)),
    );
  },

  async refresh(req: Request, res: Response) {
    const cookie = identityCookie(req);
    const native = cookie.portal === 'MEMBER' && isMobile(req);
    const token: unknown = native ? req.body?.refreshToken : req.cookies?.[cookie.name];
    if (typeof token !== 'string' || token.length > 128 || !token)
      throw new AppError('UNAUTHENTICATED', 'Please sign in');
    const { refreshToken, ...tokens } = await authService.refresh(
      token,
      requestMeta(req),
      cookie.portal,
      req.hostTenant?.id,
    );
    if (!native) res.cookie(cookie.name, refreshToken, cookieOpts(cookie.path, config.REFRESH_TOKEN_TTL_DAYS));
    ok(res, native ? { ...tokens, refreshToken } : tokens);
  },

  async logout(req: Request, res: Response) {
    const cookie = identityCookie(req);
    const token: unknown =
      cookie.portal === 'MEMBER' && isMobile(req) ? req.body?.refreshToken : req.cookies?.[cookie.name];
    await authService.logout(
      typeof token === 'string' && token.length <= 128 ? token : undefined,
      cookie.portal,
      req.hostTenant?.id,
    );
    res.clearCookie(cookie.name, cookieOpts(cookie.path, 0));
    ok(res, { loggedOut: true });
  },

  async switchTenant(req: Request, res: Response) {
    ok(res, await authService.switchTenant(req.auth as UserClaims, req.body.tenantId, req.body.kind));
  },

  async me(req: Request, res: Response) {
    ok(res, await authService.me(req.auth as UserClaims));
  },

  async previewInvitation(req: Request, res: Response) {
    const host = req.baseUrl.endsWith('/admin/auth') ? staffHost(req) : req.hostTenant;
    ok(res, await authService.previewInvitation(p<{ token: string }>(req).token, host?.id));
  },

  async acceptInvitation(req: Request, res: Response) {
    sendSession(
      req,
      res,
      await authService.acceptInvitation(
        p<{ token: string }>(req).token,
        req.body,
        requestMeta(req),
        req.hostTenant?.id,
      ),
    );
  },

  async setPassword(req: Request, res: Response) {
    const session = await authService.acceptInvitation(req.body.token, req.body, requestMeta(req), staffHost(req).id);
    sendSession(req, res, session, { passwordSet: true });
  },

  async forgotPassword(req: Request, res: Response) {
    ok(
      res,
      await staffAccountService.forgot(
        staffHost(req),
        (req.headers.host ?? '').replace(/:\d+$/, '').toLowerCase(),
        req.body.email,
      ),
    );
  },
  async resetPassword(req: Request, res: Response) {
    ok(res, await staffAccountService.reset(staffHost(req).id, req.body.token, req.body.password));
  },
  async changePassword(req: Request, res: Response) {
    ok(res, await staffAccountService.change(tenantCtx(req), req.body.currentPassword, req.body.password));
  },
  async sessions(req: Request, res: Response) {
    ok(res, await staffAccountService.sessions(tenantCtx(req)));
  },
  async revokeSession(req: Request, res: Response) {
    ok(res, await staffAccountService.revoke(tenantCtx(req), p<{ id: string }>(req).id));
  },

  // ── vendor ──
  async vendorLogin(req: Request, res: Response) {
    if (req.hostTenant) throw new AppError('FORBIDDEN', 'Open the platform console to sign in');
    const { refreshToken, ...rest } = await authService.vendorLogin(
      req.body.email,
      req.body.password,
      req.body.totp,
      requestMeta(req),
    );
    res.cookie(VENDOR_COOKIE, refreshToken, cookieOpts(vendorCookiePath(req), 1));
    ok(res, rest);
  },

  async vendorRefresh(req: Request, res: Response) {
    if (req.hostTenant) throw new AppError('FORBIDDEN', 'Open the platform console to sign in');
    const token: string | undefined = req.cookies?.[VENDOR_COOKIE];
    if (!token) throw new AppError('UNAUTHENTICATED', 'Please sign in');
    const { refreshToken, ...tokens } = await authService.refresh(token, requestMeta(req), 'VENDOR');
    res.cookie(VENDOR_COOKIE, refreshToken, cookieOpts(vendorCookiePath(req), 1));
    ok(res, tokens);
  },

  async vendorLogout(req: Request, res: Response) {
    await authService.logout(req.cookies?.[VENDOR_COOKIE], 'VENDOR');
    res.clearCookie(VENDOR_COOKIE, cookieOpts(vendorCookiePath(req), 0));
    ok(res, { loggedOut: true });
  },

  async vendorMe(req: Request, res: Response) {
    ok(res, req.vendor);
  },
};
