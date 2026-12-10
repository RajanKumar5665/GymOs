import { Router, type Request, type Response } from 'express';
import {
  CheckInInput,
  EnrollInput,
  IdParam,
  LocationCheckInInput,
  LocationCheckOutInput,
  MeasurementInput,
} from '@gymos/shared';
import { requestMeta, tenantCtx } from '../../lib/context';
import { created, ok, p, validate } from '../../lib/http';
import type { UserClaims } from '../../lib/jwt';
import { requireMemberIdentity, requireMember, requireModule } from '../../middleware/auth';
import { authLimiter, checkInLimiter, locationAttendanceLimiter } from '../../middleware/rate-limit';
import { attendanceService } from '../attendance/attendance.service';
import { memberEnrollmentSession } from '../auth/auth.controller';
import { progressService } from '../progress/progress.service';
import { memberAppService } from './member-app.service';

const memberId = (req: Request) => req.user!.memberId!;

export const memberRouter = Router();

memberRouter.post(
  '/enroll',
  requireMemberIdentity,
  authLimiter,
  validate({ body: EnrollInput }),
  async (req: Request, res: Response) => {
    const session = await memberAppService.enroll(req.auth as UserClaims, req.body, requestMeta(req));
    created(res, memberEnrollmentSession(req, res, session));
  },
);
const attendanceGate = [requireMember, requireModule('attendance')];
memberRouter.get('/attendance/location', ...attendanceGate, async (req, res) => {
  ok(res, await attendanceService.locationStatus(tenantCtx(req)));
});
memberRouter.post(
  '/attendance/location/check-in',
  ...attendanceGate,
  locationAttendanceLimiter,
  validate({ body: LocationCheckInInput }),
  async (req, res) => {
    const result = await attendanceService.locationCheckIn(tenantCtx(req), req.body);
    if (result.duplicate) ok(res, result);
    else created(res, result);
  },
);
memberRouter.post(
  '/attendance/location/check-out',
  ...attendanceGate,
  locationAttendanceLimiter,
  validate({ body: LocationCheckOutInput }),
  async (req, res) => {
    ok(res, await attendanceService.locationCheckOut(tenantCtx(req), req.body));
  },
);

memberRouter.get('/home', requireMember, async (req: Request, res: Response) => {
  ok(res, await memberAppService.home(tenantCtx(req)));
});
memberRouter.get('/activity', requireMember, requireModule('engagement'), async (req, res) => {
  const { streakDays, checkInsThisMonth } = await memberAppService.home(tenantCtx(req));
  ok(res, {
    streakDays,
    checkInsThisMonth,
    badges: [
      ...(streakDays >= 3 ? ['Three-day streak'] : []),
      ...(streakDays >= 7 ? ['Seven-day streak'] : []),
      ...(checkInsThisMonth >= 10 ? ['Ten visits this month'] : []),
    ],
  });
});
memberRouter.get('/notifications', requireMember, requireModule('automations'), async (req, res) => {
  ok(res, await memberAppService.notifications(tenantCtx(req)));
});
memberRouter.get('/memberships', requireMember, requireModule('memberships'), async (req: Request, res: Response) => {
  ok(res, await memberAppService.memberships(tenantCtx(req)));
});
memberRouter.get('/invoices', requireMember, requireModule('billing'), async (req: Request, res: Response) => {
  ok(res, await memberAppService.invoices(tenantCtx(req)));
});
memberRouter.get(
  '/invoices/:id',
  requireMember,
  requireModule('billing'),
  validate({ params: IdParam }),
  async (req: Request, res: Response) => {
    ok(res, await memberAppService.invoice(tenantCtx(req), p<{ id: string }>(req).id));
  },
);
memberRouter.post(
  '/attendance/check-in',
  requireMember,
  requireModule('attendance'),
  checkInLimiter,
  validate({ body: CheckInInput }),
  async (req: Request, res: Response) => {
    created(res, await attendanceService.memberScanKiosk(tenantCtx(req), req.body.qrPayload));
  },
);
memberRouter.get('/attendance', requireMember, requireModule('attendance'), async (req: Request, res: Response) => {
  ok(res, await memberAppService.attendance(tenantCtx(req)));
});
memberRouter.get('/qr', requireMember, requireModule('attendance'), async (req: Request, res: Response) => {
  ok(res, attendanceService.memberQr(tenantCtx(req)));
});
memberRouter.get('/measurements', requireMember, requireModule('progress'), async (req: Request, res: Response) => {
  ok(res, await progressService.list(tenantCtx(req), memberId(req)));
});
memberRouter.post(
  '/measurements',
  requireMember,
  requireModule('progress'),
  validate({ body: MeasurementInput }),
  async (req: Request, res: Response) => {
    created(res, await progressService.add(tenantCtx(req), memberId(req), req.body));
  },
);
