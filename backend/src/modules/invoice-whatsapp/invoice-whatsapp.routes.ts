import { IdParam } from '@gymos/shared';
import { Router } from 'express';
import { z } from 'zod';
import { tenantCtx } from '../../lib/context';
import { AppError } from '../../lib/errors';
import { ok, p, validate } from '../../lib/http';
import { publicRoute, requireMember, requireModule, requirePermission, requireStaff } from '../../middleware/auth';
import { invoiceWhatsAppService as service } from './invoice-whatsapp.service';

const Preference = z.strictObject({ enabled: z.boolean() });
type Id = { id: string };
export const staffInvoiceWhatsApp = Router();
staffInvoiceWhatsApp.get(
  '/members/:id',
  requireStaff,
  requireModule('members'),
  requirePermission('members.read'),
  validate({ params: IdParam }),
  async (req, res) => {
    ok(res, await service.preference(tenantCtx(req), p<Id>(req).id));
  },
);
staffInvoiceWhatsApp.put(
  '/members/:id',
  requireStaff,
  requireModule('members'),
  requirePermission('members.write'),
  validate({ params: IdParam, body: Preference }),
  async (req, res) => {
    ok(res, await service.setPreference(tenantCtx(req), p<Id>(req).id, req.body.enabled));
  },
);
staffInvoiceWhatsApp.get(
  '/invoices/:id',
  requireStaff,
  requireModule('billing'),
  requirePermission('billing.read'),
  validate({ params: IdParam }),
  async (req, res) => {
    ok(res, await service.status(tenantCtx(req), p<Id>(req).id));
  },
);

export const memberInvoiceWhatsApp = Router();
memberInvoiceWhatsApp.get('/', requireMember, requireModule('billing'), async (req, res) => {
  ok(res, await service.preference(tenantCtx(req), req.user!.memberId!));
});
memberInvoiceWhatsApp.put(
  '/',
  requireMember,
  requireModule('billing'),
  validate({ body: Preference }),
  async (req, res) => {
    ok(res, await service.setPreference(tenantCtx(req), req.user!.memberId!, req.body.enabled));
  },
);

export const whatsappWebhook = Router();
whatsappWebhook.get('/', publicRoute(), (req, res) => {
  const challenge = service.verifyWebhook(
    req.query['hub.mode'],
    req.query['hub.verify_token'],
    req.query['hub.challenge'],
  );
  res.type('text/plain').send(challenge);
});
whatsappWebhook.post('/', publicRoute(), async (req, res) => {
  const signature = req.get('X-Hub-Signature-256');
  if (!signature || !req.rawWebhookBody) throw new AppError('FORBIDDEN', 'Invalid webhook signature');
  await service.webhook(req.rawWebhookBody, signature);
  res.sendStatus(200);
});
