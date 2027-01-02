import { Router } from 'express';
import { z } from 'zod';
import {
  AcceptInvitationInput,
  IdParam,
  LoginInput,
  OtpRequestInput,
  OtpVerifyInput,
  VendorLoginInput,
  password,
  phone,
  uuid,
} from '@gymos/shared';
import { validate } from '../../lib/http';
import {
  publicRoute,
  requireIdentity,
  requireMemberIdentity,
  requireStaff,
  requireVendor,
} from '../../middleware/auth';
import { authLimiter, otpSendLimiter, refreshLimiter } from '../../middleware/rate-limit';
import { authController as c } from './auth.controller';

const TokenParam = z.object({ token: z.string().min(20).max(100) });
const login = z.union([LoginInput.shape.email, phone]);
const PortalLogin = z.object({ email: login, password: z.string().min(1).max(200) });

export const authRouter = Router();
authRouter.post('/otp/request', publicRoute(), otpSendLimiter, validate({ body: OtpRequestInput }), c.requestOtp);
authRouter.post('/otp/verify', publicRoute(), authLimiter, validate({ body: OtpVerifyInput }), c.verifyOtp);
authRouter.post('/login', publicRoute(), authLimiter, validate({ body: LoginInput }), c.login);
authRouter.post('/refresh', publicRoute(), refreshLimiter, c.refresh);
authRouter.post('/logout', publicRoute(), c.logout);
authRouter.post(
  '/switch-tenant',
  requireIdentity,
  validate({ body: z.object({ tenantId: uuid, kind: z.enum(['STAFF', 'MEMBER']).optional() }) }),
  c.switchTenant,
);
authRouter.get('/me', requireIdentity, c.me);
authRouter.get('/invitations/:token', publicRoute(), validate({ params: TokenParam }), c.previewInvitation);
authRouter.post(
  '/invitations/:token/accept',
  publicRoute(),
  authLimiter,
  validate({ params: TokenParam, body: AcceptInvitationInput }),
  c.acceptInvitation,
);

export const vendorAuthRouter = Router();
vendorAuthRouter.post('/login', publicRoute(), authLimiter, validate({ body: VendorLoginInput }), c.vendorLogin);
vendorAuthRouter.post('/refresh', publicRoute(), refreshLimiter, c.vendorRefresh);
vendorAuthRouter.post('/logout', publicRoute(), c.vendorLogout);
vendorAuthRouter.get('/me', requireVendor(), c.vendorMe);

export const platformAuthRouter = Router();
platformAuthRouter.post(
  '/sign-in',
  publicRoute(),
  authLimiter,
  validate({ body: PortalLogin.extend({ totp: VendorLoginInput.shape.totp }) }),
  c.vendorLogin,
);
platformAuthRouter.post('/refresh', publicRoute(), refreshLimiter, c.vendorRefresh);
platformAuthRouter.post('/sign-out', publicRoute(), c.vendorLogout);
platformAuthRouter.get('/me', requireVendor(), c.vendorMe);

export const staffAuthRouter = Router();
staffAuthRouter.post('/sign-in', publicRoute(), authLimiter, validate({ body: PortalLogin }), c.login);
staffAuthRouter.post('/refresh', publicRoute(), refreshLimiter, c.refresh);
staffAuthRouter.post('/sign-out', publicRoute(), c.logout);
staffAuthRouter.get('/me', requireStaff, c.me);
staffAuthRouter.get('/invitations/:token', publicRoute(), validate({ params: TokenParam }), c.previewInvitation);
staffAuthRouter.post(
  '/set-password',
  publicRoute(),
  authLimiter,
  validate({ body: AcceptInvitationInput.partial({ fullName: true }).extend(TokenParam.shape) }),
  c.setPassword,
);
staffAuthRouter.post(
  '/forgot-password',
  publicRoute(),
  otpSendLimiter,
  validate({ body: z.object({ email: login }) }),
  c.forgotPassword,
);
staffAuthRouter.post(
  '/reset-password',
  publicRoute(),
  authLimiter,
  validate({ body: TokenParam.extend({ password }) }),
  c.resetPassword,
);
staffAuthRouter.post(
  '/change-password',
  requireStaff,
  authLimiter,
  validate({ body: z.object({ currentPassword: z.string().min(1).max(200), password }) }),
  c.changePassword,
);
staffAuthRouter.get('/sessions', requireStaff, c.sessions);
staffAuthRouter.delete('/sessions/:id', requireStaff, validate({ params: IdParam }), c.revokeSession);

export const memberAuthRouter = Router();
memberAuthRouter.post('/otp/request', publicRoute(), otpSendLimiter, validate({ body: OtpRequestInput }), c.requestOtp);
memberAuthRouter.post('/otp/verify', publicRoute(), authLimiter, validate({ body: OtpVerifyInput }), c.verifyOtp);
memberAuthRouter.post('/refresh', publicRoute(), refreshLimiter, c.refresh);
memberAuthRouter.post('/sign-out', publicRoute(), c.logout);
memberAuthRouter.get('/me', requireMemberIdentity, c.me);
memberAuthRouter.post(
  '/switch-tenant',
  requireMemberIdentity,
  validate({ body: z.object({ tenantId: uuid }) }),
  c.switchTenant,
);
