import { Router } from 'express';
import { z } from 'zod';
import { ExpensePeriod } from '@gymos/shared';
import { tenantCtx } from '../../lib/context';
import { ok, q, validate } from '../../lib/http';
import { requireModule, requirePermission, requireStaff } from '../../middleware/auth';
import { insightsService as service } from './insights.service';

export const insightsRouter = Router();
insightsRouter.get(
  '/retention',
  requireStaff,
  requireModule('retention'),
  requirePermission('reports.read'),
  validate({ query: z.object({ days: z.coerce.number().int().min(7).max(60).default(14) }) }),
  async (req, res) => {
    ok(res, await service.retention(tenantCtx(req), q<{ days: number }>(req).days));
  },
);
insightsRouter.get(
  '/gst',
  requireStaff,
  requireModule('advanced_reports'),
  requirePermission('reports.read'),
  requirePermission('billing.read'),
  validate({ query: ExpensePeriod }),
  async (req, res) => {
    ok(res, await service.gst(tenantCtx(req), q<ExpensePeriod>(req)));
  },
);
