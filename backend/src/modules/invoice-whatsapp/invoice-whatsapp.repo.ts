import { sql, type Db } from '../../db/sql';

export type DeliveryState =
  | 'QUEUED'
  | 'SENDING'
  | 'RETRY'
  | 'ACCEPTED'
  | 'SENT'
  | 'DELIVERED'
  | 'READ'
  | 'SKIPPED'
  | 'FAILED'
  | 'UNKNOWN';
export type MessageStatus = 'SENT' | 'DELIVERED' | 'READ' | 'FAILED';

export const invoiceWhatsAppRepo = {
  create(db: Db, tenantId: string, invoiceId: string) {
    return db.exec(
      sql`INSERT INTO gym.invoice_whatsapp_deliveries (tenant_id, invoice_id) VALUES ($1,$2)
      ON CONFLICT (tenant_id, invoice_id) DO NOTHING`,
      [tenantId, invoiceId],
    );
  },
  preference(db: Db, tenantId: string, memberId: string) {
    return db.maybeOne<{ enabled: boolean; phone: string }>(
      sql`
      SELECT enabled, phone FROM gym.invoice_whatsapp_preferences WHERE tenant_id = $1 AND member_id = $2
    `,
      [tenantId, memberId],
    );
  },
  savePreference(db: Db, tenantId: string, memberId: string, number: string, enabled: boolean, source: 'APP' | 'DESK') {
    return db.exec(
      sql`INSERT INTO gym.invoice_whatsapp_preferences (tenant_id, member_id, phone, enabled, source)
      VALUES ($1,$2,$3,$4,$5) ON CONFLICT (tenant_id, member_id) DO UPDATE
      SET phone = EXCLUDED.phone, enabled = EXCLUDED.enabled, source = EXCLUDED.source, updated_at = now()`,
      [tenantId, memberId, number, enabled, source],
    );
  },
  invalidatePhone(db: Db, tenantId: string, memberId: string, number: string) {
    return db.exec(
      sql`UPDATE gym.invoice_whatsapp_preferences SET enabled = false, updated_at = now()
      WHERE tenant_id = $1 AND member_id = $2 AND phone <> $3 AND enabled`,
      [tenantId, memberId, number],
    );
  },
  claim(db: Db, tenantId: string, invoiceId: string) {
    return db.maybeOne<{
      id: string;
      invoiceNumber: string;
      date: string;
      invoiceStatus: string;
      memberStatus: string;
      name: string;
      phone: string;
      optedPhone: string | null;
      enabled: boolean | null;
      total: number;
      paid: number;
    }>(
      sql`
      SELECT d.id, i.invoice_number AS "invoiceNumber", i.invoice_date::text AS date, i.status AS "invoiceStatus",
        m.status AS "memberStatus", m.full_name AS name, m.phone, p.phone AS "optedPhone", p.enabled,
        i.total_paise AS total, i.paid_paise AS paid
      FROM gym.invoice_whatsapp_deliveries d
      JOIN gym.invoices i ON i.tenant_id = d.tenant_id AND i.id = d.invoice_id
      JOIN gym.members m ON m.tenant_id = i.tenant_id AND m.id = i.member_id
      LEFT JOIN gym.invoice_whatsapp_preferences p ON p.tenant_id = m.tenant_id AND p.member_id = m.id
      WHERE d.tenant_id = $1 AND d.invoice_id = $2 AND d.state IN ('QUEUED','RETRY') FOR UPDATE OF d
    `,
      [tenantId, invoiceId],
    );
  },
  start(db: Db, tenantId: string, id: string, recipient: string) {
    return db.exec(
      sql`UPDATE gym.invoice_whatsapp_deliveries SET state = 'SENDING', recipient = $3, reason = NULL, updated_at = now()
      WHERE tenant_id = $1 AND id = $2`,
      [tenantId, id, recipient],
    );
  },
  finish(db: Db, tenantId: string, id: string, state: DeliveryState, reason: string | null, providerId: string | null) {
    return db.exec(
      sql`UPDATE gym.invoice_whatsapp_deliveries SET state = $3, reason = $4,
      provider_message_id = COALESCE($5, provider_message_id), updated_at = now()
      WHERE tenant_id = $1 AND id = $2 AND state IN ('QUEUED','RETRY','SENDING','UNKNOWN')
        AND (provider_message_id IS NULL OR provider_message_id = $5)`,
      [tenantId, id, state, reason, providerId],
    );
  },
  stale(db: Db, tenantId: string, invoiceId: string) {
    return db.exec(
      sql`UPDATE gym.invoice_whatsapp_deliveries SET state = 'UNKNOWN', reason = 'PROVIDER_RESPONSE_UNCERTAIN', updated_at = now()
      WHERE tenant_id = $1 AND invoice_id = $2 AND state = 'SENDING' AND updated_at < now() - interval '5 minutes'`,
      [tenantId, invoiceId],
    );
  },
  status(db: Db, tenantId: string, invoiceId: string) {
    return db.maybeOne<{ state: DeliveryState; reason: string | null; updatedAt: string }>(
      sql`
      SELECT CASE WHEN state = 'SENDING' AND updated_at < now() - interval '5 minutes' THEN 'UNKNOWN' ELSE state END AS state,
        CASE WHEN state = 'SENDING' AND updated_at < now() - interval '5 minutes' THEN 'PROVIDER_RESPONSE_UNCERTAIN' ELSE reason END AS reason,
        updated_at AS "updatedAt" FROM gym.invoice_whatsapp_deliveries WHERE tenant_id = $1 AND invoice_id = $2
    `,
      [tenantId, invoiceId],
    );
  },
  receipt(db: Db, tenantId: string, id: string, providerId: string, recipient: string, state: MessageStatus) {
    return db.exec(
      sql`UPDATE gym.invoice_whatsapp_deliveries SET state = $5, provider_message_id = $3,
        reason = CASE WHEN $5 = 'FAILED' THEN 'DELIVERY_FAILED' ELSE NULL END, updated_at = now()
      WHERE tenant_id = $1 AND id = $2 AND recipient = $4 AND (provider_message_id IS NULL OR provider_message_id = $3)
        AND CASE $5
          WHEN 'SENT' THEN state IN ('SENDING','UNKNOWN','ACCEPTED')
          WHEN 'FAILED' THEN state IN ('SENDING','UNKNOWN','ACCEPTED','SENT')
          WHEN 'DELIVERED' THEN state IN ('SENDING','UNKNOWN','ACCEPTED','SENT','FAILED')
          WHEN 'READ' THEN state IN ('SENDING','UNKNOWN','ACCEPTED','SENT','FAILED','DELIVERED')
          ELSE false END
    `,
      [tenantId, id, providerId, recipient, state],
    );
  },
};
