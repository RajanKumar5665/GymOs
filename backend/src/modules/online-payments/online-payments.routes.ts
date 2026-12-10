import { Router } from 'express';
import { IdParam } from '@gymos/shared';
import { tenantCtx } from '../../lib/context';
import { AppError } from '../../lib/errors';
import { ok, p, validate } from '../../lib/http';
import { publicRoute, requireMember, requireModule, requirePermission, requireStaff } from '../../middleware/auth';
import { onlinePaymentsService as service } from './online-payments.service';

export const memberCheckoutRouter = Router();
memberCheckoutRouter.post(
  '/invoices/:id/checkout',
  requireMember,
  requireModule('online_payments'),
  requireModule('billing'),
  validate({ params: IdParam }),
  async (req, res) => {
    ok(res, await service.start(tenantCtx(req), p<{ id: string }>(req).id));
  },
);
export const onlinePaymentsRouter = Router();
onlinePaymentsRouter.get(
  '/',
  requireStaff,
  requireModule('online_payments'),
  requirePermission('billing.read'),
  async (req, res) => {
    ok(res, await service.review(tenantCtx(req)));
  },
);

export const razorpayWebhookRouter = Router();
razorpayWebhookRouter.post('/:id', publicRoute(), validate({ params: IdParam }), async (req, res) => {
  const signature = req.get('X-Razorpay-Signature');
  if (!signature || !req.rawWebhookBody) throw new AppError('FORBIDDEN', 'Invalid webhook signature');
  await service.webhook(p<{ id: string }>(req).id, req.rawWebhookBody, signature);
  res.sendStatus(204);
});
