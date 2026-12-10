import { sql, type Db } from '../../db/sql';

export interface Checkout {
  id: string;
  invoiceId: string;
  amountPaise: number;
  expiresAt: Date;
  state: 'PENDING' | 'OPEN' | 'PAID' | 'REVIEW' | 'CLOSED';
  providerId: string | null;
  url: string | null;
}

const fields = sql`id, invoice_id AS "invoiceId", amount_paise AS "amountPaise", expires_at AS "expiresAt",
  state, provider_link_id AS "providerId", checkout_url AS url`;

export const onlinePaymentsRepo = {
  holding(db: Db, tenant: string, invoice: string) {
    return db.maybeOne<Checkout>(
      sql`SELECT ${fields} FROM gym.online_checkouts
      WHERE tenant_id = $1 AND invoice_id = $2 AND
        (state = 'OPEN' OR (state = 'PENDING' AND expires_at > clock_timestamp()))
      ORDER BY expires_at DESC LIMIT 1`,
      [tenant, invoice],
    );
  },
  create(db: Db, tenant: string, invoice: string, amount: number) {
    return db.one<Checkout>(
      sql`INSERT INTO gym.online_checkouts (tenant_id, invoice_id, amount_paise, expires_at)
      VALUES ($1, $2, $3, date_trunc('second', clock_timestamp()) + interval '20 minutes') RETURNING ${fields}`,
      [tenant, invoice, amount],
    );
  },
  ready(db: Db, tenant: string, id: string, providerId: string, url: string) {
    return db.maybeOne<Checkout>(
      sql`UPDATE gym.online_checkouts SET provider_link_id = $3, checkout_url = $4, state = 'OPEN'
      WHERE tenant_id = $1 AND id = $2 AND state = 'PENDING' AND expires_at > clock_timestamp() RETURNING ${fields}`,
      [tenant, id, providerId, url],
    );
  },
  find(db: Db, tenant: string, id: string) {
    return db.maybeOne<Checkout>(sql`SELECT ${fields} FROM gym.online_checkouts WHERE tenant_id = $1 AND id = $2`, [
      tenant,
      id,
    ]);
  },
  lock(db: Db, tenant: string, id: string) {
    return db.maybeOne<Checkout>(
      sql`SELECT ${fields} FROM gym.online_checkouts WHERE tenant_id = $1 AND id = $2 FOR UPDATE`,
      [tenant, id],
    );
  },
  close(db: Db, tenant: string, id: string, providerId: string) {
    return db.exec(
      sql`UPDATE gym.online_checkouts SET provider_link_id = $3, state = 'CLOSED'
      WHERE tenant_id = $1 AND id = $2 AND state IN ('PENDING','OPEN')`,
      [tenant, id, providerId],
    );
  },
  settle(db: Db, tenant: string, id: string, state: 'PAID' | 'REVIEW', providerId: string, paymentId: string) {
    return db.exec(
      sql`UPDATE gym.online_checkouts SET state = $3, provider_link_id = $4, provider_payment_id = $5
      WHERE tenant_id = $1 AND id = $2`,
      [tenant, id, state, providerId, paymentId],
    );
  },
  review(db: Db, tenant: string, branches: string[] | null) {
    return db.many<{ id: string; invoiceId: string; invoiceNumber: string; amountPaise: number; paymentId: string }>(
      sql`
      SELECT o.id, o.invoice_id AS "invoiceId", i.invoice_number AS "invoiceNumber", o.amount_paise AS "amountPaise",
        o.provider_payment_id AS "paymentId"
      FROM gym.online_checkouts o JOIN gym.invoices i ON i.tenant_id = o.tenant_id AND i.id = o.invoice_id
      WHERE o.tenant_id = $1 AND o.state = 'REVIEW' AND ($2::uuid[] IS NULL OR i.branch_id = ANY($2))
      ORDER BY o.created_at DESC, o.id DESC LIMIT 100`,
      [tenant, branches],
    );
  },
};
