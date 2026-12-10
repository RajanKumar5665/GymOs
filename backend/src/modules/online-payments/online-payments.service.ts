import { z } from 'zod';
import { config } from '../../config';
import { withTenant } from '../../db/sql';
import { createRazorpayLink, isRazorpaySignature } from '../../integrations/razorpay';
import { branchScope, type TenantCtx } from '../../lib/context';
import { AppError, notFound } from '../../lib/errors';
import { billingService } from '../billing/billing.service';
import { paymentSetupService } from '../onboarding/payment-setup.service';
import { audit, SYSTEM_ACTOR } from '../platform/audit.repo';
import { onlinePaymentsRepo as repo } from './online-payments.repo';

const Event = z.object({
  event: z.enum(['payment_link.paid', 'payment_link.cancelled', 'payment_link.expired']),
  payload: z.object({
    payment_link: z.object({
      entity: z.object({
        id: z.string().regex(/^plink_[a-zA-Z0-9]+$/),
        reference_id: z.uuid(),
        status: z.enum(['paid', 'cancelled', 'expired']),
        amount: z.number().int().positive(),
        amount_paid: z.number().int().nonnegative(),
        currency: z.literal('INR'),
      }),
    }),
    payment: z
      .object({
        entity: z.object({
          id: z.string().regex(/^pay_[a-zA-Z0-9]+$/),
          amount: z.number().int().positive(),
          currency: z.literal('INR'),
          status: z.string(),
          captured: z.boolean(),
          amount_refunded: z.number().int().nonnegative(),
        }),
      })
      .optional(),
  }),
});

function assertLiveCredentials(keyId: string) {
  if (config.isProd && !keyId.startsWith('rzp_live_')) {
    throw new AppError('CONFLICT', 'This gym has not configured live online payments');
  }
}

export const onlinePaymentsService = {
  async start(ctx: TenantCtx, id: string) {
    const credentials = await paymentSetupService.checkoutCredentials(ctx.tenantId);
    if (!credentials) throw new AppError('CONFLICT', 'Online payments are not configured for this gym');
    assertLiveCredentials(credentials.keyId);
    const { attempt, invoiceNumber, existing } = await withTenant(ctx, async (db) => {
      const invoice = await billingService.lockForCheckout(db, ctx.tenantId, id);
      if (!invoice || invoice.memberId !== ctx.memberId) throw notFound('Invoice');
      const balance = invoice.totalPaise - invoice.paidPaise;
      if (!['ISSUED', 'PARTIALLY_PAID'].includes(invoice.status) || balance < 100) {
        throw new AppError('INVOICE_NOT_PAYABLE', 'This invoice has no balance eligible for online payment');
      }
      const prior = await repo.holding(db, ctx.tenantId, id);
      if (prior) return { attempt: prior, invoiceNumber: invoice.invoiceNumber, existing: true };
      const attempt = await repo.create(db, ctx.tenantId, id, balance);
      return { attempt, invoiceNumber: invoice.invoiceNumber, existing: false };
    });
    if (existing) {
      if (attempt.state === 'OPEN' && attempt.url && attempt.expiresAt.getTime() > Date.now()) {
        return { url: attempt.url, expiresAt: attempt.expiresAt };
      }
      if (attempt.state === 'OPEN')
        throw new AppError('CONFLICT', 'Waiting for Razorpay to confirm the previous checkout has closed');
      throw new AppError(
        'CONFLICT',
        'A checkout request is pending. Try again after ' + attempt.expiresAt.toISOString() + '.',
      );
    }
    let link: Awaited<ReturnType<typeof createRazorpayLink>>;
    try {
      link = await createRazorpayLink(credentials, {
        reference: attempt.id,
        amountPaise: attempt.amountPaise,
        expiresAt: attempt.expiresAt,
        description: ctx.tenantName + ' invoice ' + invoiceNumber,
      });
    } catch {
      // Keep the reservation until expiry. A network failure may occur after the provider creates a link.
      throw new AppError(
        'CONFLICT',
        'The payment link could not be confirmed. Try again after the pending checkout expires.',
      );
    }
    const ready = await withTenant(ctx, (db) => repo.ready(db, ctx.tenantId, attempt.id, link.providerId, link.url));
    if (!ready?.url) throw new AppError('CONFLICT', 'This payment link is no longer available. Refresh your invoices.');
    return { url: ready.url, expiresAt: ready.expiresAt };
  },

  async webhook(tenantId: string, raw: Buffer, signature: string) {
    const secret = await paymentSetupService.webhookSecret(tenantId);
    if (!secret || !isRazorpaySignature(raw, signature, secret))
      throw new AppError('FORBIDDEN', 'Invalid webhook signature');
    const parsed = Event.safeParse(JSON.parse(raw.toString('utf8')));
    if (!parsed.success) return;
    const event = parsed.data;
    const link = event.payload.payment_link.entity;
    const payment = event.payload.payment?.entity;
    await withTenant(tenantId, async (db) => {
      const match = await repo.find(db, tenantId, link.reference_id);
      if (!match) return;
      const invoice = await billingService.lockForCheckout(db, tenantId, match.invoiceId);
      const attempt = await repo.lock(db, tenantId, match.id);
      if (
        !invoice ||
        !attempt ||
        ['PAID', 'REVIEW'].includes(attempt.state) ||
        (attempt.providerId && attempt.providerId !== link.id) ||
        attempt.amountPaise !== link.amount
      )
        return;
      if (event.event !== 'payment_link.paid') {
        if (event.event === 'payment_link.' + link.status && link.amount_paid === 0)
          await repo.close(db, tenantId, attempt.id, link.id);
        return;
      }
      if (
        link.status !== 'paid' ||
        link.amount_paid !== attempt.amountPaise ||
        !payment?.captured ||
        payment.status !== 'captured' ||
        payment.amount !== attempt.amountPaise ||
        payment.amount_refunded > 0
      )
        return;
      const canApply =
        ['ISSUED', 'PARTIALLY_PAID'].includes(invoice.status) &&
        invoice.totalPaise - invoice.paidPaise === payment.amount;
      await repo.settle(db, tenantId, attempt.id, canApply ? 'PAID' : 'REVIEW', link.id, payment.id);
      if (canApply) {
        await billingService.recordPayment(
          db,
          { tenantId, userId: null, actor: SYSTEM_ACTOR },
          invoice.id,
          { amountPaise: payment.amount, method: 'ONLINE', reference: payment.id },
          null,
          payment.id,
        );
      } else {
        await audit(db, SYSTEM_ACTOR, {
          tenantId,
          action: 'payment.reconcile',
          entityType: 'invoice',
          entityId: invoice.id,
          after: { amountPaise: payment.amount, providerPaymentId: payment.id },
        });
      }
    });
  },
  review(ctx: TenantCtx) {
    return withTenant(ctx, (db) => repo.review(db, ctx.tenantId, branchScope(ctx)));
  },
};
