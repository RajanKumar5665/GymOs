import { sql, type Db } from '../../db/sql';

export interface AutomationRule {
  id: string;
  trigger: 'MEMBERSHIP_EXPIRING' | 'DUE_PENDING' | 'BIRTHDAY' | 'ABSENT_DAYS' | 'WELCOME';
  params: Record<string, number>;
  channel: 'WHATSAPP';
  templateKey: string;
  isEnabled: boolean;
}

export const automationsRepo = {
  async insertDefault(db: Db, tenantId: string, r: Omit<AutomationRule, 'id' | 'isEnabled'>) {
    await db.exec(
      sql`INSERT INTO gym.automation_rules (tenant_id, trigger, params, channel, template_key)
          VALUES ($1, $2, $3, $4, $5) ON CONFLICT (tenant_id, trigger, template_key) DO NOTHING`,
      [tenantId, r.trigger, JSON.stringify(r.params), r.channel, r.templateKey],
    );
  },
  list(db: Db, tenantId: string) {
    return db.many<AutomationRule>(
      sql`SELECT id, trigger, params, 'WHATSAPP' AS channel, template_key AS "templateKey", (is_enabled AND channel = 'WHATSAPP') AS "isEnabled"
          FROM gym.automation_rules WHERE tenant_id = $1 ORDER BY trigger`,
      [tenantId],
    );
  },
  update(
    db: Db,
    tenantId: string,
    id: string,
    patch: { isEnabled: boolean; channel: string; params: Record<string, number> },
  ) {
    return db.one<AutomationRule>(
      sql`UPDATE gym.automation_rules SET is_enabled = $3, channel = $4, params = $5 WHERE tenant_id = $1 AND id = $2
          RETURNING id, trigger, params, channel, template_key AS "templateKey", is_enabled AS "isEnabled"`,
      [tenantId, id, patch.isEnabled, patch.channel, JSON.stringify(patch.params)],
    );
  },

  /** Reserve a message (dedupe). Returns null when this exact message was already queued/sent. */
  reserveMessage(
    db: Db,
    tenantId: string,
    m: { memberId: string | null; channel: string; templateKey: string; recipient: string; dedupeKey: string },
  ) {
    return db.maybeOne<{ id: string }>(
      sql`INSERT INTO gym.message_log (tenant_id, member_id, channel, template_key, recipient, dedupe_key, status)
          VALUES ($1, $2, $3, $4, $5, $6, 'QUEUED') ON CONFLICT (tenant_id, dedupe_key) DO NOTHING RETURNING id`,
      [tenantId, m.memberId, m.channel, m.templateKey, m.recipient, m.dedupeKey],
    );
  },
  async markMessage(
    db: Db,
    tenantId: string,
    id: string,
    status: 'SENT' | 'FAILED',
    providerMsgId: string | null,
    error: string | null,
  ) {
    await db.exec(
      sql`UPDATE gym.message_log SET status = $3, provider_msg_id = $4, error = $5 WHERE tenant_id = $1 AND id = $2`,
      [tenantId, id, status, providerMsgId, error],
    );
  },
  messages(db: Db, tenantId: string, limit: number) {
    return db.many<{
      id: string;
      channel: string;
      templateKey: string;
      recipient: string;
      status: string;
      error: string | null;
      createdAt: string;
    }>(
      sql`SELECT id, channel, template_key AS "templateKey", recipient, status, error, created_at AS "createdAt"
          FROM gym.message_log WHERE tenant_id = $1 ORDER BY created_at DESC LIMIT $2`,
      [tenantId, limit],
    );
  },

  dueOn(db: Db, tenantId: string, date: string) {
    return db.many<{
      memberId: string;
      fullName: string;
      phone: string;
      invoiceId: string;
      invoiceNumber: string;
      balancePaise: number;
      dueDate: string;
    }>(
      sql`SELECT m.id AS "memberId", m.full_name AS "fullName", m.phone, i.id AS "invoiceId", i.invoice_number AS "invoiceNumber",
                 (i.total_paise - i.paid_paise) AS "balancePaise", i.due_date AS "dueDate"
          FROM gym.invoices i JOIN gym.members m ON m.tenant_id = i.tenant_id AND m.id = i.member_id
          WHERE i.tenant_id = $1 AND i.status IN ('ISSUED','PARTIALLY_PAID') AND i.due_date = $2::date AND m.status = 'ACTIVE'`,
      [tenantId, date],
    );
  },

  birthdays(db: Db, tenantId: string, date: string) {
    return db.many<{ memberId: string; fullName: string; phone: string }>(
      sql`SELECT id AS "memberId", full_name AS "fullName", phone FROM gym.members
          WHERE tenant_id = $1 AND status = 'ACTIVE' AND date_of_birth IS NOT NULL
            AND to_char(date_of_birth, 'MM-DD') = to_char($2::date, 'MM-DD')`,
      [tenantId, date],
    );
  },

  /** Members with a running membership who haven't checked in for exactly N days (so they get one nudge). */
  absent(db: Db, tenantId: string, today: string, days: number, tz: string) {
    return db.many<{ memberId: string; fullName: string; phone: string }>(
      sql`SELECT m.id AS "memberId", m.full_name AS "fullName", m.phone
          FROM gym.members m
          JOIN gym.memberships ms ON ms.tenant_id = m.tenant_id AND ms.member_id = m.id
               AND ms.status = 'ACTIVE' AND ms.start_date <= $2::date AND ms.end_date >= $2::date
          JOIN LATERAL (SELECT max(a.checked_in_at) AS last FROM gym.attendance a
                        WHERE a.tenant_id = m.tenant_id AND a.member_id = m.id AND a.outcome IN ('ALLOWED','ALLOWED_WITH_WARNING')) la ON true
          WHERE m.tenant_id = $1 AND m.status = 'ACTIVE' AND la.last IS NOT NULL
            AND (la.last AT TIME ZONE $4)::date = $2::date - $3::int`,
      [tenantId, today, days, tz],
    );
  },
};
