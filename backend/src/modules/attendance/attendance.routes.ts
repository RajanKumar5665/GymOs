import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import {
  AttendanceListQuery,
  AttendanceLocationSettings,
  IdParam,
  KioskCreateInput,
  KioskPairInput,
  ManualCheckInInput,
  ScanMemberQrInput,
  uuid,
} from '@gymos/shared';
import { tenantCtx } from '../../lib/context';
import { created, ok, p, q, validate } from '../../lib/http';
import { publicRoute, requireKiosk, requireModule, requirePermission, requireStaff } from '../../middleware/auth';
import { authLimiter, checkInLimiter } from '../../middleware/rate-limit';
import { attendanceService } from './attendance.service';

type Id = { id: string };

const staff = {
  async list(req: Request, res: Response) {
    const page = await attendanceService.list(tenantCtx(req), q(req));
    ok(res, page.data, page.meta);
  },
  async manual(req: Request, res: Response) {
    created(res, await attendanceService.manual(tenantCtx(req), req.body.memberId, req.body.branchId));
  },
  async scanMemberQr(req: Request, res: Response) {
    created(res, await attendanceService.staffScanMemberQr(tenantCtx(req), req.body.qrPayload, req.body.branchId));
  },
  async listKiosks(req: Request, res: Response) {
    ok(res, await attendanceService.listKiosks(tenantCtx(req)));
  },
  async createKiosk(req: Request, res: Response) {
    created(res, await attendanceService.createKiosk(tenantCtx(req), req.body));
  },
  async repairKiosk(req: Request, res: Response) {
    ok(res, await attendanceService.repairKiosk(tenantCtx(req), p<Id>(req).id));
  },
  async revokeKiosk(req: Request, res: Response) {
    ok(res, await attendanceService.revokeKiosk(tenantCtx(req), p<Id>(req).id));
  },
};

/** Mounted at /gym. */
export const attendanceRouter = Router();
// Mounted at /gym alongside other routers → guards are per-route, never router.use().
const gate = [requireStaff, requireModule('attendance')];
attendanceRouter.get('/attendance/locations', ...gate, requirePermission('branches.manage'), async (req, res) => {
  ok(res, await attendanceService.locationSettings(tenantCtx(req)));
});
attendanceRouter.put(
  '/attendance/locations/:id',
  ...gate,
  requirePermission('branches.manage'),
  validate({ params: IdParam, body: AttendanceLocationSettings }),
  async (req, res) => {
    ok(res, await attendanceService.setLocation(tenantCtx(req), p<Id>(req).id, req.body));
  },
);
attendanceRouter.get(
  '/attendance/:id/evidence',
  ...gate,
  requirePermission('attendance.manage'),
  validate({ params: IdParam }),
  async (req, res) => {
    ok(res, await attendanceService.locationEvidence(tenantCtx(req), p<Id>(req).id));
  },
);
attendanceRouter.post(
  '/attendance/:id/close',
  ...gate,
  requirePermission('attendance.manage'),
  validate({ params: IdParam }),
  async (req, res) => {
    ok(res, await attendanceService.staffClose(tenantCtx(req), p<Id>(req).id));
  },
);
attendanceRouter.get(
  '/attendance',
  ...gate,
  requirePermission('attendance.read'),
  validate({ query: AttendanceListQuery }),
  staff.list,
);
attendanceRouter.post(
  '/attendance/manual',
  ...gate,
  requirePermission('attendance.write'),
  validate({ body: ManualCheckInInput }),
  staff.manual,
);
attendanceRouter.post(
  '/attendance/scan-member-qr',
  ...gate,
  requirePermission('attendance.write'),
  validate({ body: ScanMemberQrInput.extend({ branchId: uuid.optional() }) }),
  staff.scanMemberQr,
);
attendanceRouter.get('/kiosks', ...gate, requirePermission('attendance.manage'), staff.listKiosks);
attendanceRouter.post(
  '/kiosks',
  ...gate,
  requirePermission('attendance.manage'),
  validate({ body: KioskCreateInput }),
  staff.createKiosk,
);
attendanceRouter.post(
  '/kiosks/:id/pairing-code',
  ...gate,
  requirePermission('attendance.manage'),
  validate({ params: IdParam }),
  staff.repairKiosk,
);
attendanceRouter.delete(
  '/kiosks/:id',
  ...gate,
  requirePermission('attendance.manage'),
  validate({ params: IdParam }),
  staff.revokeKiosk,
);

/** Mounted at /kiosk – used by the entrance tablet. */
export const kioskRouter = Router();
kioskRouter.post(
  '/pair',
  publicRoute(),
  authLimiter,
  validate({ body: KioskPairInput }),
  async (req: Request, res: Response) => {
    ok(res, await attendanceService.pairKiosk(req.body.code, req.hostTenant?.id));
  },
);
kioskRouter.get('/qr', requireKiosk, async (req: Request, res: Response) => {
  ok(res, await attendanceService.kioskQr(req.kiosk!));
});
kioskRouter.post(
  '/scan',
  requireKiosk,
  checkInLimiter,
  validate({ body: z.object({ qrPayload: z.string().min(10).max(500) }) }),
  async (req: Request, res: Response) => {
    const k = req.kiosk!;
    created(
      res,
      await attendanceService.scanMemberQr(
        { tenantId: k.tenantId, branchId: k.branchId, recordedBy: null, kioskId: k.id },
        req.body.qrPayload,
      ),
    );
  },
);
