import type { ExpensePeriod, GstInvoiceRow, GstRegister, RetentionMember } from '@gymos/shared';
import { sql, type Db } from '../../db/sql';

const gstScope = sql`i.tenant_id = $1 AND ($2::uuid[] IS NULL OR i.branch_id = ANY($2))
  AND i.invoice_date BETWEEN $3 AND $4 AND i.status NOT IN ('DRAFT','VOID')`;

export const insightsRepo = {
  retention(
    db: Db,
    tenant: string,
    branches: string[] | null,
    today: string,
    inactiveSince: string,
    expiry: string,
    zone: string,
  ) {
    return db.many<RetentionMember>(
      sql`
      SELECT m.id, m.full_name AS "fullName", b.name AS "branchName",
        s.end_date::text AS "endDate", last_visit.at AS "lastVisitAt",
        risk.lapsing, risk.absent
      FROM gym.members m
      JOIN gym.branches b ON b.tenant_id = m.tenant_id AND b.id = m.home_branch_id
      JOIN LATERAL (
        SELECT x.start_date, x.end_date FROM gym.memberships x WHERE x.tenant_id = m.tenant_id AND x.member_id = m.id
          AND x.status IN ('ACTIVE','UPCOMING') AND x.start_date <= $3 AND x.end_date >= $3
        ORDER BY x.end_date DESC, x.id LIMIT 1
      ) s ON true
      LEFT JOIN LATERAL (
        SELECT a.checked_in_at AS at FROM gym.attendance a WHERE a.tenant_id = m.tenant_id AND a.member_id = m.id
          AND a.outcome IN ('ALLOWED','ALLOWED_WITH_WARNING') ORDER BY a.checked_in_at DESC LIMIT 1
      ) last_visit ON true
      CROSS JOIN LATERAL (SELECT
        COALESCE((last_visit.at AT TIME ZONE $6)::date, greatest((m.created_at AT TIME ZONE $6)::date, s.start_date)) <= $4 AS absent,
        s.end_date <= $5 AND NOT EXISTS (SELECT FROM gym.memberships renewed
          WHERE renewed.tenant_id = m.tenant_id AND renewed.member_id = m.id
            AND renewed.status = 'UPCOMING' AND renewed.start_date = s.end_date + 1) AS lapsing
      ) risk
      WHERE m.tenant_id = $1 AND m.status = 'ACTIVE' AND ($2::uuid[] IS NULL OR m.home_branch_id = ANY($2))
        AND (risk.absent OR risk.lapsing)
      ORDER BY s.end_date, m.id LIMIT 250
    `,
      [tenant, branches, today, inactiveSince, expiry, zone],
    );
  },
  gstTotals(db: Db, tenant: string, branches: string[] | null, period: ExpensePeriod) {
    return db.one<GstRegister['totals']>(
      sql`SELECT count(*)::int AS "invoiceCount",
      COALESCE(sum(i.total_paise - i.cgst_paise - i.sgst_paise - i.igst_paise),0)::bigint AS "taxablePaise",
      COALESCE(sum(i.cgst_paise),0)::bigint AS "cgstPaise", COALESCE(sum(i.sgst_paise),0)::bigint AS "sgstPaise",
      COALESCE(sum(i.igst_paise),0)::bigint AS "igstPaise", COALESCE(sum(i.total_paise),0)::bigint AS "totalPaise"
      FROM gym.invoices i WHERE ${gstScope}`,
      [tenant, branches, period.from, period.to],
    );
  },
  gstInvoices(db: Db, tenant: string, branches: string[] | null, period: ExpensePeriod) {
    return db.many<GstInvoiceRow>(
      sql`SELECT i.id, i.invoice_number AS "invoiceNumber", i.invoice_date::text AS date,
      i.place_of_supply AS "placeOfSupply", b.name AS "branchName",
      i.total_paise - i.cgst_paise - i.sgst_paise - i.igst_paise AS "taxablePaise",
      i.cgst_paise AS "cgstPaise", i.sgst_paise AS "sgstPaise", i.igst_paise AS "igstPaise", i.total_paise AS "totalPaise"
      FROM gym.invoices i JOIN gym.branches b ON b.tenant_id = i.tenant_id AND b.id = i.branch_id
      WHERE ${gstScope} ORDER BY i.invoice_date DESC, i.id DESC LIMIT 250`,
      [tenant, branches, period.from, period.to],
    );
  },
};
