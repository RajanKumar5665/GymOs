import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { isoDate } from '@gymos/shared';
import { tenantCtx } from '../../lib/context';
import { ok, q, validate } from '../../lib/http';
import { requireModule, requirePermission, requireStaff } from '../../middleware/auth';
import { dashboardService } from './dashboard.service';

export const dashboardRouter = Router();
dashboardRouter.get(
  '/dashboard',
  requireStaff,
  requireModule('dashboard'),
  requirePermission('dashboard.read'),
  async (req: Request, res: Response) => {
    ok(res, await dashboardService.stats(tenantCtx(req)));
  },
);
dashboardRouter.get(
  '/reports/summary',
  requireStaff,
  requireModule('reports'),
  requirePermission('reports.read'),
  validate({ query: z.object({ from: isoDate, to: isoDate }) }),
  async (req: Request, res: Response) => {
    const { from, to } = q<{ from: string; to: string }>(req);
    ok(res, await dashboardService.report(tenantCtx(req), from, to));
  },
);
