import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { IdParam, PaginationQuery, PaymentInput, positivePaise, uuid } from '@gymos/shared';
import { tenantCtx } from '../../lib/context';
import { ok, p, q, validate } from '../../lib/http';
import { requireModule, requirePermission, requireStaff } from '../../middleware/auth';
import { membershipsService } from '../memberships/memberships.service';
import { billingService } from './billing.service';

type Id = { id: string };
const InvoiceListQuery = PaginationQuery.extend({
  memberId: uuid.optional(),
  status: z.enum(['ISSUED', 'PARTIALLY_PAID', 'PAID', 'VOID']).optional(),
  dues: z.stringbool().optional(),
});
const RefundInput = z.object({ amountPaise: positivePaise, reason: z.string().trim().min(3).max(500) });
const VoidInput = z.object({ reason: z.string().trim().min(3).max(500) });

const controller = {
  async list(req: Request, res: Response) {
    const page = await billingService.list(tenantCtx(req), q(req));
    ok(res, page.data, page.meta);
  },
  async detail(req: Request, res: Response) {
    ok(res, await billingService.detail(tenantCtx(req), p<Id>(req).id));
  },
  async collect(req: Request, res: Response) {
    const key = (req.headers['idempotency-key'] as string | undefined)?.slice(0, 100) ?? null;
    ok(res, await billingService.collectPayment(tenantCtx(req), p<Id>(req).id, req.body, key));
  },
  async refund(req: Request, res: Response) {
    ok(res, await billingService.refund(tenantCtx(req), p<Id>(req).id, req.body));
  },
  async void(req: Request, res: Response) {
    ok(res, await membershipsService.voidInvoice(tenantCtx(req), p<Id>(req).id, req.body.reason));
  },
};

export const billingRouter = Router();
// Mounted at /gym alongside other routers → guards are per-route, never router.use().
const gate = [requireStaff, requireModule('billing')];
billingRouter.get(
  '/invoices',
  ...gate,
  requirePermission('billing.read'),
  validate({ query: InvoiceListQuery }),
  controller.list,
);
billingRouter.get(
  '/invoices/:id',
  ...gate,
  requirePermission('billing.read'),
  validate({ params: IdParam }),
  controller.detail,
);
billingRouter.post(
  '/invoices/:id/payments',
  ...gate,
  requirePermission('payments.collect'),
  validate({ params: IdParam, body: PaymentInput }),
  controller.collect,
);
billingRouter.post(
  '/invoices/:id/void',
  ...gate,
  requirePermission('billing.void'),
  validate({ params: IdParam, body: VoidInput }),
  controller.void,
);
billingRouter.post(
  '/payments/:id/refund',
  ...gate,
  requirePermission('payments.refund'),
  validate({ params: IdParam, body: RefundInput }),
  controller.refund,
);
