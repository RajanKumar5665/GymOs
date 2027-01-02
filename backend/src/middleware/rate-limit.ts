import { rateLimit } from 'express-rate-limit';
import type { Request } from 'express';
import { config } from '../config';

const handler = (_req: Request, res: import('express').Response) =>
  res.status(429).json({ error: { code: 'RATE_LIMITED', message: 'Too many requests. Please wait and try again.' } });

const common = { standardHeaders: 'draft-8' as const, legacyHeaders: false, handler, skip: () => config.isTest };

/** General API limit per IP. */
export const apiLimiter = rateLimit({ ...common, windowMs: 60_000, limit: 600 });

/** Login / OTP verify: 20 per 15 min per IP. */
export const authLimiter = rateLimit({ ...common, windowMs: 15 * 60_000, limit: 20 });

/**
 * Session refresh runs on every page load and a whole gym shares one IP, so it must not use up the sign-in limit.
 * Refresh tokens are long random values, so this does not help anyone guess one.
 */
export const refreshLimiter = rateLimit({ ...common, windowMs: 15 * 60_000, limit: 600 });

/** OTP sending is expensive and abusable: 10 per hour per IP (per-phone limit lives in the service). */
export const otpSendLimiter = rateLimit({ ...common, windowMs: 60 * 60_000, limit: 10 });

/** Check-in: 12 per minute per IP. */
export const checkInLimiter = rateLimit({ ...common, windowMs: 60_000, limit: 12 });
// Authenticated members may share the gym Wi-Fi; throttle each member independently.
export const locationAttendanceLimiter = rateLimit({
  ...common,
  windowMs: 60_000,
  limit: 12,
  keyGenerator: (req) => req.user!.id,
});
