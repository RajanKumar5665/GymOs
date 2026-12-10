import type { Invoice, InvoiceLine, Payment } from '@gymos/shared';
import { Params, sql, type Db } from '../../db/sql';
import { displayIdentities } from '../../db/identity-display.repo';
import type { Cursor } from '../../lib/pagination';

const INVOICE_COLS = sql`i.id, i.invoice_number AS "invoiceNumber", i.invoice_date AS "invoiceDate", i.member_id AS "memberId",
  i.customer_name AS "memberName", i.branch_id AS "branchId", i.subtotal_paise AS "subtotalPaise",
  i.discount_paise AS "discountPaise", i.cgst_paise AS "cgstPaise", i.sgst_paise AS "sgstPaise", i.igst_paise AS "igstPaise",
  i.total_paise AS "totalPaise", i.paid_paise AS "paidPaise", (i.total_paise - i.paid_paise) AS "balancePaise",
  i.due_date AS "dueDate", i.status, i.created_at AS "createdAt"`;

export interface InvoiceInsert {
  branchId: string;
  memberId: string | null;
  invoiceNumber: string;
  invoiceDate: string;
  placeOfSupply: string | null;
  customerName: string;
  subtotalPaise: number;
  discountPaise: number;
  cgstPaise: number;
  sgstPaise: number;
  igstPaise: number;
  totalPaise: number;
  dueDate: string | null;
  createdBy: string | null;
}

export interface LineInsert {
  description: string;
  hsnSac: string | null;
  quantity: number;
  unitPricePaise: number;
  discountPaise: number;
  gstRateBp: number;
  taxablePaise: number;
  taxPaise: number;
  lineTotalPaise: number;
  refType: string | null;
  refId: string | null;
}

export const billingRepo = {
  /** Gap-free & concurrency-safe: the upsert row-locks the counter until the transaction ends. */
  async nextInvoiceNumber(db: Db, tenantId: string, prefix: string, fiscalYear: string): Promise<number> {
    const r = await db.one<{ n: number }>(
      sql`INSERT INTO gym.invoice_sequences (tenant_id, prefix, fiscal_year, last_number) VALUES ($1, $2, $3, 1)
          ON CONFLICT (tenant_id, prefix, fiscal_year) DO UPDATE SET last_number = gym.invoice_sequences.last_number + 1
          RETURNING last_number AS n`,
      [tenantId, prefix, fiscalYear],
    );
    return r.n;
  },

  insertInvoice(db: Db, tenantId: string, i: InvoiceInsert) {
    return db.one<{ id: string }>(
      sql`INSERT INTO gym.invoices (tenant_id, branch_id, member_id, invoice_number, invoice_date, place_of_supply, customer_name,
                                    subtotal_paise, discount_paise, cgst_paise, sgst_paise, igst_paise, total_paise, due_date,
                                    status, created_by)
          VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, 'ISSUED', $15) RETURNING id`,
      [
        tenantId,
        i.branchId,
        i.memberId,
        i.invoiceNumber,
        i.invoiceDate,
        i.placeOfSupply,
        i.customerName,
        i.subtotalPaise,
        i.discountPaise,
        i.cgstPaise,
        i.sgstPaise,
        i.igstPaise,
        i.totalPaise,
        i.dueDate,
        i.createdBy,
      ],
    );
  },

  async insertLine(db: Db, tenantId: string, invoiceId: string, l: LineInsert) {
    await db.exec(
      sql`INSERT INTO gym.invoice_lines (tenant_id, invoice_id, description, hsn_sac, quantity, unit_price_paise, discount_paise,
                                         gst_rate_bp, taxable_paise, tax_paise, line_total_paise, ref_type, ref_id)
          VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
      [
        tenantId,
        invoiceId,
        l.description,
        l.hsnSac,
        l.quantity,
        l.unitPricePaise,
        l.discountPaise,
        l.gstRateBp,
        l.taxablePaise,
        l.taxPaise,
        l.lineTotalPaise,
        l.refType,
        l.refId,
      ],
    );
  },

  async setLineRef(db: Db, tenantId: string, invoiceId: string, refType: string, refId: string) {
    await db.exec(
      sql`UPDATE gym.invoice_lines SET ref_id = $4 WHERE tenant_id = $1 AND invoice_id = $2 AND ref_type = $3 AND ref_id IS NULL`,
      [tenantId, invoiceId, refType, refId],
    );
  },

  lockInvoice(db: Db, tenantId: string, id: string) {
    return db.maybeOne<{
      id: string;
      status: string;
      totalPaise: number;
      paidPaise: number;
      memberId: string | null;
      invoiceNumber: string;
    }>(
      sql`SELECT id, status, total_paise AS "totalPaise", paid_paise AS "paidPaise", member_id AS "memberId", invoice_number AS "invoiceNumber"
          FROM gym.invoices WHERE tenant_id = $1 AND id = $2 FOR UPDATE`,
      [tenantId, id],
    );
  },

  insertPayment(
    db: Db,
    tenantId: string,
    p: {
      invoiceId: string;
      amountPaise: number;
      method: string;
      reference: string | null;
      notes: string | null;
      receivedBy: string | null;
      idempotencyKey: string | null;
      refundOfPaymentId?: string | null;
      providerPaymentId?: string;
    },
  ) {
    return db.maybeOne<{ id: string }>(
      sql`INSERT INTO gym.payments (tenant_id, invoice_id, amount_paise, method, reference, notes, received_by, idempotency_key, refund_of_payment_id, gateway, gateway_payment_id)
          VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
          ON CONFLICT (tenant_id, idempotency_key) WHERE idempotency_key IS NOT NULL DO NOTHING
          RETURNING id`,
      [
        tenantId,
        p.invoiceId,
        p.amountPaise,
        p.method,
        p.reference,
        p.notes,
        p.receivedBy,
        p.idempotencyKey,
        p.refundOfPaymentId ?? null,
        p.providerPaymentId ? 'RAZORPAY' : null,
        p.providerPaymentId ?? null,
      ],
    );
  },

  paymentByIdempotencyKey(db: Db, tenantId: string, key: string) {
    return db.maybeOne<{ id: string; invoiceId: string }>(
      sql`SELECT id, invoice_id AS "invoiceId" FROM gym.payments WHERE tenant_id = $1 AND idempotency_key = $2`,
      [tenantId, key],
    );
  },

  paymentWithInvoice(db: Db, tenantId: string, id: string) {
    return db.maybeOne<{ amountPaise: number; memberId: string | null; invoiceNumber: string }>(
      sql`SELECT p.amount_paise AS "amountPaise", i.member_id AS "memberId", i.invoice_number AS "invoiceNumber"
          FROM gym.payments p JOIN gym.invoices i ON i.tenant_id = p.tenant_id AND i.id = p.invoice_id
          WHERE p.tenant_id = $1 AND p.id = $2`,
      [tenantId, id],
    );
  },

  getPayment(db: Db, tenantId: string, id: string) {
    return db.maybeOne<{
      id: string;
      invoiceId: string;
      amountPaise: number;
      method: string;
      refundOfPaymentId: string | null;
    }>(
      sql`SELECT id, invoice_id AS "invoiceId", amount_paise AS "amountPaise", method, refund_of_payment_id AS "refundOfPaymentId"
          FROM gym.payments WHERE tenant_id = $1 AND id = $2`,
      [tenantId, id],
    );
  },

  async refundedFor(db: Db, tenantId: string, paymentId: string) {
    const r = await db.one<{ n: number }>(
      sql`SELECT COALESCE(-sum(amount_paise), 0)::bigint AS n FROM gym.payments
          WHERE tenant_id = $1 AND refund_of_payment_id = $2`,
      [tenantId, paymentId],
    );
    return r.n;
  },

  /** Recompute paid total + status from the payments ledger (single source of truth). */
  async recomputeInvoice(db: Db, tenantId: string, id: string) {
    await db.exec(
      sql`UPDATE gym.invoices i SET
            paid_paise = p.paid,
            status = CASE WHEN i.status = 'VOID' THEN 'VOID'
                          WHEN p.paid >= i.total_paise THEN 'PAID'
                          WHEN p.paid > 0 THEN 'PARTIALLY_PAID'
                          ELSE 'ISSUED' END
          FROM (SELECT COALESCE(sum(amount_paise), 0) AS paid FROM gym.payments WHERE tenant_id = $1 AND invoice_id = $2) p
          WHERE i.tenant_id = $1 AND i.id = $2`,
      [tenantId, id],
    );
  },

  async voidInvoice(db: Db, tenantId: string, id: string, reason: string) {
    await db.exec(sql`UPDATE gym.invoices SET status = 'VOID', void_reason = $3 WHERE tenant_id = $1 AND id = $2`, [
      tenantId,
      id,
      reason,
    ]);
  },

  list(
    db: Db,
    tenantId: string,
    f: {
      memberId?: string;
      status?: string;
      dues?: boolean;
      branchScope: string[] | null;
      cursor: Cursor | null;
      limit: number;
    },
  ) {
    const ps = new Params(tenantId);
    const where = ['i.tenant_id = $1'];
    if (f.memberId) where.push(`i.member_id = ${ps.add(f.memberId)}`);
    if (f.status) where.push(`i.status = ${ps.add(f.status)}`);
    if (f.dues) where.push(`i.status IN ('ISSUED','PARTIALLY_PAID')`);
    if (f.branchScope) where.push(`i.branch_id = ANY(${ps.add(f.branchScope)}::uuid[])`);
    if (f.cursor)
      where.push(`(i.created_at, i.id) < (${ps.add(f.cursor.createdAt)}::timestamptz, ${ps.add(f.cursor.id)}::uuid)`);
    return db.many<Invoice & { createdAt: string }>(
      `SELECT ${INVOICE_COLS} FROM gym.invoices i WHERE ${where.join(' AND ')}
       ORDER BY ${f.dues ? 'i.due_date NULLS LAST, ' : ''}i.created_at DESC, i.id DESC LIMIT ${ps.add(f.limit + 1)}`,
      ps.values,
    );
  },

  get(db: Db, tenantId: string, id: string) {
    return db.maybeOne<Invoice>(sql`SELECT ${INVOICE_COLS} FROM gym.invoices i WHERE i.tenant_id = $1 AND i.id = $2`, [
      tenantId,
      id,
    ]);
  },

  lines(db: Db, tenantId: string, invoiceId: string) {
    return db.many<InvoiceLine>(
      sql`SELECT description, hsn_sac AS "hsnSac", quantity, unit_price_paise AS "unitPricePaise", gst_rate_bp AS "gstRateBp",
                 taxable_paise AS "taxablePaise", tax_paise AS "taxPaise", line_total_paise AS "lineTotalPaise"
          FROM gym.invoice_lines WHERE tenant_id = $1 AND invoice_id = $2 ORDER BY id`,
      [tenantId, invoiceId],
    );
  },

  async payments(db: Db, tenantId: string, invoiceId: string): Promise<Payment[]> {
    const rows = await db.many<Omit<Payment, 'receivedByName'> & { identityId: string | null }>(
      sql`SELECT p.id, p.invoice_id AS "invoiceId", p.amount_paise AS "amountPaise", p.method, p.reference,
                 p.received_at AS "receivedAt", u.identity_id AS "identityId"
          FROM gym.payments p
          LEFT JOIN gym.users u ON u.tenant_id = p.tenant_id AND u.id = p.received_by
          WHERE p.tenant_id = $1 AND p.invoice_id = $2 ORDER BY p.received_at`,
      [tenantId, invoiceId],
    );
    const people = await displayIdentities(
      db,
      rows.map((row) => row.identityId),
    );
    return rows.map(({ identityId, ...row }) => ({
      ...row,
      receivedByName: identityId ? (people.get(identityId)?.fullName ?? null) : null,
    }));
  },

  async seller(db: Db, tenantId: string, branchId: string) {
    const tenant = await (db.control ?? db).one<{ name: string; legalName: string | null; gstin: string | null }>(
      sql`SELECT name, legal_name AS "legalName", gstin FROM platform.tenants WHERE id = $1`,
      [tenantId],
    );
    const branch = await db.one<{ gstin: string | null; branchName: string; address: Record<string, string> }>(
      sql`SELECT gstin, name AS "branchName", address FROM gym.branches WHERE tenant_id = $1 AND id = $2`,
      [tenantId, branchId],
    );
    return { ...tenant, ...branch, gstin: branch.gstin ?? tenant.gstin };
  },

  async memberDue(db: Db, tenantId: string, memberId: string) {
    const r = await db.one<{ n: number }>(
      sql`SELECT COALESCE(sum(total_paise - paid_paise), 0)::bigint AS n FROM gym.invoices
          WHERE tenant_id = $1 AND member_id = $2 AND status IN ('ISSUED','PARTIALLY_PAID')`,
      [tenantId, memberId],
    );
    return r.n;
  },

  /** Revenue = sum of payments (cash basis) in [from, to) instants. */
  async revenue(db: Db, tenantId: string, from: string, to: string, branchScope: string[] | null) {
    const r = await db.one<{ n: number }>(
      sql`SELECT COALESCE(sum(p.amount_paise), 0)::bigint AS n
          FROM gym.payments p JOIN gym.invoices i ON i.tenant_id = p.tenant_id AND i.id = p.invoice_id
          WHERE p.tenant_id = $1 AND p.received_at >= $2::timestamptz AND p.received_at < $3::timestamptz
            AND ($4::uuid[] IS NULL OR i.branch_id = ANY($4::uuid[]))`,
      [tenantId, from, to, branchScope],
    );
    return r.n;
  },

  async totalDues(db: Db, tenantId: string, branchScope: string[] | null) {
    const r = await db.one<{ n: number }>(
      sql`SELECT COALESCE(sum(total_paise - paid_paise), 0)::bigint AS n FROM gym.invoices
          WHERE tenant_id = $1 AND status IN ('ISSUED','PARTIALLY_PAID') AND ($2::uuid[] IS NULL OR branch_id = ANY($2::uuid[]))`,
      [tenantId, branchScope],
    );
    return r.n;
  },

  /** Revenue grouped by day (reports). */
  revenueByDay(db: Db, tenantId: string, from: string, to: string, tz: string) {
    return db.many<{ day: string; amountPaise: number; count: number }>(
      sql`SELECT to_char((p.received_at AT TIME ZONE $4)::date, 'YYYY-MM-DD') AS day,
                 sum(p.amount_paise)::bigint AS "amountPaise", count(*)::int AS count
          FROM gym.payments p
          WHERE p.tenant_id = $1 AND p.received_at >= $2::timestamptz AND p.received_at < $3::timestamptz
          GROUP BY 1 ORDER BY 1`,
      [tenantId, from, to, tz],
    );
  },

  revenueByMethod(db: Db, tenantId: string, from: string, to: string) {
    return db.many<{ method: string; amountPaise: number }>(
      sql`SELECT method, sum(amount_paise)::bigint AS "amountPaise" FROM gym.payments
          WHERE tenant_id = $1 AND received_at >= $2::timestamptz AND received_at < $3::timestamptz
          GROUP BY method ORDER BY 2 DESC`,
      [tenantId, from, to],
    );
  },

  gstSummary(db: Db, tenantId: string, fromDate: string, toDate: string) {
    return db.one<{
      invoices: number;
      taxablePaise: number;
      cgstPaise: number;
      sgstPaise: number;
      igstPaise: number;
      totalPaise: number;
    }>(
      sql`SELECT count(*)::int AS invoices,
                 COALESCE(sum(total_paise - cgst_paise - sgst_paise - igst_paise), 0)::bigint AS "taxablePaise",
                 COALESCE(sum(cgst_paise), 0)::bigint AS "cgstPaise", COALESCE(sum(sgst_paise), 0)::bigint AS "sgstPaise",
                 COALESCE(sum(igst_paise), 0)::bigint AS "igstPaise", COALESCE(sum(total_paise), 0)::bigint AS "totalPaise"
          FROM gym.invoices WHERE tenant_id = $1 AND status <> 'VOID' AND invoice_date BETWEEN $2::date AND $3::date`,
      [tenantId, fromDate, toDate],
    );
  },
};
