import type { ProductInput, ProductStock, StockMovement } from '@gymos/shared';
import { sql, type Db } from '../../db/sql';

const fields = sql`p.id, p.name, p.sku, p.hsn, p.price_paise AS "pricePaise", p.gst_rate_bp AS "gstRateBp", p.active`;

export const commerceRepo = {
  list(db: Db, tenant: string, branch: string, activeOnly: boolean, search: string) {
    return db.many<ProductStock>(
      sql`SELECT ${fields}, COALESCE(s.quantity,0) AS quantity FROM gym.products p
      LEFT JOIN gym.product_stock s ON s.tenant_id = p.tenant_id AND s.product_id = p.id AND s.branch_id = $2
      WHERE p.tenant_id = $1 AND (NOT $3 OR p.active)
        AND ($4 = '' OR strpos(lower(p.name), lower($4)) > 0 OR strpos(lower(p.sku), lower($4)) > 0)
      ORDER BY p.active DESC, p.name, p.id LIMIT 150`,
      [tenant, branch, activeOnly, search],
    );
  },
  create(db: Db, tenant: string, input: ProductInput) {
    return db.one<{ id: string }>(
      sql`INSERT INTO gym.products (tenant_id, sku, name, hsn, price_paise, gst_rate_bp)
      VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
      [tenant, input.sku, input.name, input.hsn ?? null, input.pricePaise, input.gstRateBp],
    );
  },
  changeStatus(db: Db, tenant: string, id: string, active: boolean) {
    return db.maybeOne<{ id: string }>(
      sql`UPDATE gym.products SET active = $3 WHERE tenant_id = $1 AND id = $2 RETURNING id`,
      [tenant, id, active],
    );
  },
  updateProduct(db: Db, tenant: string, id: string, input: ProductInput) {
    return db.maybeOne<{ id: string }>(
      sql`UPDATE gym.products SET sku = $3, name = $4, hsn = $5,
      price_paise = $6, gst_rate_bp = $7 WHERE tenant_id = $1 AND id = $2 RETURNING id`,
      [tenant, id, input.sku, input.name, input.hsn ?? null, input.pricePaise, input.gstRateBp],
    );
  },
  product(db: Db, tenant: string, productId: string) {
    return db.maybeOne<Omit<ProductStock, 'quantity'>>(
      sql`SELECT ${fields} FROM gym.products p
      WHERE p.tenant_id = $1 AND p.id = $2 FOR SHARE`,
      [tenant, productId],
    );
  },
  ensureStock(db: Db, tenant: string, branch: string, product: string) {
    return db.exec(
      sql`INSERT INTO gym.product_stock (tenant_id, branch_id, product_id) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`,
      [tenant, branch, product],
    );
  },
  adjustStock(db: Db, tenant: string, branch: string, product: string, delta: number) {
    return db.maybeOne<{ quantity: number }>(
      sql`UPDATE gym.product_stock SET quantity = quantity + $4
      WHERE tenant_id = $1 AND branch_id = $2 AND product_id = $3 AND quantity + $4 BETWEEN 0 AND 1000000
      RETURNING quantity`,
      [tenant, branch, product, delta],
    );
  },
  movement(
    db: Db,
    tenant: string,
    branch: string,
    product: string,
    delta: number,
    reason: string,
    invoice: string | null,
  ) {
    return db.exec(
      sql`INSERT INTO gym.stock_movements
      (tenant_id, branch_id, product_id, delta, reason, invoice_id) VALUES ($1, $2, $3, $4, $5, $6)`,
      [tenant, branch, product, delta, reason, invoice],
    );
  },
  movements(db: Db, tenant: string, branch: string) {
    return db.many<StockMovement>(
      sql`SELECT m.id, p.name, m.delta, m.reason, m.invoice_id AS "invoiceId", m.created_at AS "createdAt"
      FROM gym.stock_movements m JOIN gym.products p ON p.tenant_id = m.tenant_id AND p.id = m.product_id
      WHERE m.tenant_id = $1 AND m.branch_id = $2 ORDER BY m.created_at DESC, m.id DESC LIMIT 100`,
      [tenant, branch],
    );
  },
  claimCheckout(db: Db, tenant: string, requestId: string, branch: string, digest: string) {
    return db.exec(
      sql`INSERT INTO gym.pos_checkouts (tenant_id, request_id, branch_id, digest)
      VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING`,
      [tenant, requestId, branch, digest],
    );
  },
  priorCheckout(db: Db, tenant: string, requestId: string) {
    return db.one<{ invoiceId: string; digest: string }>(
      sql`SELECT invoice_id AS "invoiceId", digest
      FROM gym.pos_checkouts WHERE tenant_id = $1 AND request_id = $2`,
      [tenant, requestId],
    );
  },
  finishCheckout(db: Db, tenant: string, requestId: string, invoiceId: string) {
    return db.exec(sql`UPDATE gym.pos_checkouts SET invoice_id = $3 WHERE tenant_id = $1 AND request_id = $2`, [
      tenant,
      requestId,
      invoiceId,
    ]);
  },
};
