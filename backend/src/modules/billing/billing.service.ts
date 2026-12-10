/**
 * GST invoices & payments. Invoices are immutable once issued: corrections = void (if unpaid) or refund.
 * Payments are a ledger; invoice.paid_paise is always recomputed from it.
 */
import type { InvoiceDetail, PaymentInput } from '@gymos/shared';
import { inOrder, withTenant, type Db } from '../../db/sql';
import { queueRepo } from '../../jobs/queue.repo';
import { branchScope, type TenantCtx } from '../../lib/context';
import { addDays, todayInTenant } from '../../lib/dates';
import { AppError, notFound } from '../../lib/errors';
import { computeLine, fiscalYear, formatInvoiceNumber, splitTax } from '../../lib/gst';
import { decodeCursor, toPage } from '../../lib/pagination';
import { audit } from '../platform/audit.repo';
import { tenantLookup } from '../platform/tenant-lookup.repo';
import { onlinePaymentsRepo } from '../online-payments/online-payments.repo';
import { invoiceWhatsAppRepo } from '../invoice-whatsapp/invoice-whatsapp.repo';
import { billingRepo } from './billing.repo';

export interface NewLine {
  description: string;
  hsnSac: string | null;
  unitPricePaise: number;
  quantity: number;
  discountPaise: number;
  gstRateBp: number;
  priceIncludesGst: boolean;
  refType: string | null;
  refId: string | null;
}

export interface NewInvoice {
  branch: { id: string; code: string; stateCode: string | null };
  member: { id: string; fullName: string } | null;
  lines: NewLine[];
  invoiceDate: string;
  dueDate: string | null;
}

export const billingService = {
  lockForCheckout: billingRepo.lockInvoice,
  /** Create an ISSUED invoice inside the caller's transaction. */
  async createInvoice(db: Db, ctx: Pick<TenantCtx, 'tenantId' | 'userId' | 'actor'>, inv: NewInvoice) {
    const tenant = await tenantLookup.byId(ctx.tenantId);
    // Place of supply = branch state; customer state is unknown for walk-ins → intra-state.
    const intraState = true;
    let subtotal = 0;
    let discount = 0;
    let tax = 0;
    const computed = inv.lines.map((l) => {
      let c;
      try {
        c = computeLine(l);
      } catch {
        throw new AppError('DISCOUNT_EXCEEDS_PRICE', 'Discount cannot be more than the price');
      }
      // subtotal shows the pre-discount taxable value so the invoice reads: subtotal − discount + GST = total
      const preDiscountTaxable = l.priceIncludesGst
        ? Math.round((c.grossPaise * 10_000) / (10_000 + l.gstRateBp))
        : c.grossPaise;
      subtotal += preDiscountTaxable;
      discount += preDiscountTaxable - c.taxablePaise;
      tax += c.taxPaise;
      return { l, c };
    });
    const total = computed.reduce((s, x) => s + x.c.lineTotalPaise, 0);
    const { cgst, sgst, igst } = splitTax(tax, intraState);

    const fy = fiscalYear(inv.invoiceDate);
    const n = await billingRepo.nextInvoiceNumber(db, ctx.tenantId, inv.branch.code, fy);
    const invoiceNumber = formatInvoiceNumber(inv.branch.code, fy, n);

    const { id } = await billingRepo.insertInvoice(db, ctx.tenantId, {
      branchId: inv.branch.id,
      memberId: inv.member?.id ?? null,
      invoiceNumber,
      invoiceDate: inv.invoiceDate,
      placeOfSupply: inv.branch.stateCode ?? tenant?.stateCode ?? null,
      customerName: inv.member?.fullName ?? 'Walk-in customer',
      subtotalPaise: subtotal,
      discountPaise: discount,
      cgstPaise: cgst,
      sgstPaise: sgst,
      igstPaise: igst,
      totalPaise: total,
      dueDate: total > 0 ? inv.dueDate : null,
      createdBy: ctx.userId,
    });
    for (const { l, c } of computed) {
      await billingRepo.insertLine(db, ctx.tenantId, id, {
        description: l.description,
        hsnSac: l.hsnSac,
        quantity: l.quantity,
        unitPricePaise: l.unitPricePaise,
        discountPaise: l.discountPaise,
        gstRateBp: l.gstRateBp,
        taxablePaise: c.taxablePaise,
        taxPaise: c.taxPaise,
        lineTotalPaise: c.lineTotalPaise,
        refType: l.refType,
        refId: l.refId,
      });
    }
    if (total === 0) await billingRepo.recomputeInvoice(db, ctx.tenantId, id); // free plans → PAID
    await audit(db, ctx.actor, {
      tenantId: ctx.tenantId,
      action: 'invoice.issue',
      entityType: 'invoice',
      entityId: id,
      after: { invoiceNumber, total },
    });
    if (inv.member) {
      await invoiceWhatsAppRepo.create(db, ctx.tenantId, id);
      await queueRepo.enqueue(
        db,
        'notify.invoice-whatsapp',
        { tenantId: ctx.tenantId, invoiceId: id },
        {
          tenantId: ctx.tenantId,
          dedupeKey: 'invoice-whatsapp:' + id,
        },
      );
    }
    return { id, invoiceNumber, totalPaise: total };
  },

  /** Record a payment inside the caller's transaction. Idempotent per Idempotency-Key. */
  async recordPayment(
    db: Db,
    ctx: Pick<TenantCtx, 'tenantId' | 'actor'> & { userId: string | null },
    invoiceId: string,
    input: PaymentInput,
    idempotencyKey: string | null,
    providerPaymentId?: string,
  ) {
    if (idempotencyKey) {
      const prior = await billingRepo.paymentByIdempotencyKey(db, ctx.tenantId, idempotencyKey);
      if (prior) return { paymentId: prior.id, duplicate: true };
    }
    const inv = await billingRepo.lockInvoice(db, ctx.tenantId, invoiceId);
    if (!inv) throw notFound('Invoice');
    if (!providerPaymentId && (await onlinePaymentsRepo.holding(db, ctx.tenantId, invoiceId))) {
      throw new AppError(
        'CONFLICT',
        'An online checkout is pending. Wait for it to close before taking payment at the desk.',
      );
    }
    if (!['ISSUED', 'PARTIALLY_PAID'].includes(inv.status))
      throw new AppError('INVOICE_NOT_PAYABLE', `Invoice is ${inv.status.toLowerCase().replace('_', ' ')}`);
    const balance = inv.totalPaise - inv.paidPaise;
    if (input.amountPaise > balance)
      throw new AppError('PAYMENT_EXCEEDS_BALANCE', `Only ${balance / 100} is due on this invoice`, {
        balancePaise: balance,
      });

    const row = await billingRepo.insertPayment(db, ctx.tenantId, {
      invoiceId,
      amountPaise: input.amountPaise,
      method: input.method,
      reference: input.reference ?? null,
      notes: input.notes ?? null,
      receivedBy: ctx.userId,
      idempotencyKey,
      providerPaymentId,
    });
    if (!row) {
      const prior = await billingRepo.paymentByIdempotencyKey(db, ctx.tenantId, idempotencyKey!);
      return { paymentId: prior!.id, duplicate: true };
    }
    await billingRepo.recomputeInvoice(db, ctx.tenantId, invoiceId);
    await audit(db, ctx.actor, {
      tenantId: ctx.tenantId,
      action: 'payment.record',
      entityType: 'payment',
      entityId: row.id,
      after: { invoiceId, ...input },
    });
    if (inv.memberId) {
      await queueRepo.enqueue(
        db,
        'notify.payment-received',
        { tenantId: ctx.tenantId, paymentId: row.id },
        { tenantId: ctx.tenantId, dedupeKey: `payment:${row.id}` },
      );
    }
    return { paymentId: row.id, duplicate: false };
  },

  collectPayment(ctx: TenantCtx, invoiceId: string, input: PaymentInput, idempotencyKey: string | null) {
    return withTenant(ctx, async (db) => {
      await this.assertInvoiceInScope(db, ctx, invoiceId);
      const result = await this.recordPayment(db, ctx, invoiceId, input, idempotencyKey);
      return { ...result, invoice: await this.detailIn(db, ctx, invoiceId) };
    });
  },

  refund(ctx: TenantCtx, paymentId: string, input: { amountPaise: number; reason: string }) {
    return withTenant(ctx, async (db) => {
      const pay = await billingRepo.getPayment(db, ctx.tenantId, paymentId);
      if (!pay || pay.amountPaise < 0) throw notFound('Payment');
      await this.assertInvoiceInScope(db, ctx, pay.invoiceId);
      await billingRepo.lockInvoice(db, ctx.tenantId, pay.invoiceId);
      const already = await billingRepo.refundedFor(db, ctx.tenantId, paymentId);
      if (input.amountPaise > pay.amountPaise - already)
        throw new AppError('PAYMENT_EXCEEDS_BALANCE', 'Refund is more than the refundable amount');
      const row = await billingRepo.insertPayment(db, ctx.tenantId, {
        invoiceId: pay.invoiceId,
        amountPaise: -input.amountPaise,
        method: pay.method,
        reference: null,
        notes: input.reason,
        receivedBy: ctx.userId,
        idempotencyKey: null,
        refundOfPaymentId: paymentId,
      });
      await billingRepo.recomputeInvoice(db, ctx.tenantId, pay.invoiceId);
      await audit(db, ctx.actor, {
        tenantId: ctx.tenantId,
        action: 'payment.refund',
        entityType: 'payment',
        entityId: row!.id,
        after: { refundOf: paymentId, ...input },
      });
      return this.detailIn(db, ctx, pay.invoiceId);
    });
  },

  /** Void an unpaid invoice. Linked memberships are cancelled by the memberships module listener. */
  async voidIn(db: Db, ctx: TenantCtx, invoiceId: string, reason: string) {
    const inv = await billingRepo.lockInvoice(db, ctx.tenantId, invoiceId);
    if (!inv) throw notFound('Invoice');
    if (inv.status === 'VOID') return;
    if (await onlinePaymentsRepo.holding(db, ctx.tenantId, invoiceId)) {
      throw new AppError('CONFLICT', 'An online checkout is open for this invoice');
    }
    if (inv.paidPaise !== 0)
      throw new AppError('INVOICE_NOT_PAYABLE', 'Refund all payments before voiding this invoice');
    await billingRepo.voidInvoice(db, ctx.tenantId, invoiceId, reason);
    await audit(db, ctx.actor, {
      tenantId: ctx.tenantId,
      action: 'invoice.void',
      entityType: 'invoice',
      entityId: invoiceId,
      after: { reason },
    });
  },

  list(ctx: TenantCtx, query: { memberId?: string; status?: string; dues?: boolean; cursor?: string; limit: number }) {
    return withTenant(ctx, async (db) => {
      const rows = await billingRepo.list(db, ctx.tenantId, {
        ...query,
        branchScope: branchScope(ctx),
        cursor: decodeCursor(query.cursor),
      });
      return toPage(rows, query.limit);
    });
  },

  detail(ctx: TenantCtx, id: string) {
    return withTenant(ctx, (db) => this.detailIn(db, ctx, id));
  },

  async detailIn(
    db: Db,
    ctx: Pick<TenantCtx, 'tenantId'> & Partial<Pick<TenantCtx, 'allBranches' | 'branchIds'>>,
    id: string,
  ): Promise<InvoiceDetail> {
    const inv = await billingRepo.get(db, ctx.tenantId, id);
    if (!inv) throw notFound('Invoice');
    const [lines, payments, seller] = await inOrder(
      () => billingRepo.lines(db, ctx.tenantId, id),
      () => billingRepo.payments(db, ctx.tenantId, id),
      () => billingRepo.seller(db, ctx.tenantId, inv.branchId),
    );
    return { ...inv, lines, payments, seller };
  },

  async assertInvoiceInScope(db: Db, ctx: TenantCtx, invoiceId: string) {
    const inv = await billingRepo.get(db, ctx.tenantId, invoiceId);
    if (!inv) throw notFound('Invoice');
    if (!ctx.allBranches && !ctx.branchIds.includes(inv.branchId)) throw notFound('Invoice');
    return inv;
  },

  memberDue: billingRepo.memberDue,
  linkLineRef: billingRepo.setLineRef,
  paymentWithInvoice: billingRepo.paymentWithInvoice,
  revenue: billingRepo.revenue,
  totalDues: billingRepo.totalDues,
  revenueByDay: billingRepo.revenueByDay,
  revenueByMethod: billingRepo.revenueByMethod,
  gstSummary: billingRepo.gstSummary,

  defaultDueDate(timezone: string, days: number) {
    return addDays(todayInTenant(timezone), days);
  },
};
