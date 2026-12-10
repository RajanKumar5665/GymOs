import type { AuditLog, SubscriptionPlan, Tenant, TenantLifecycle } from '@gymos/shared';
import { Params, sql, type Db } from '../../db/sql';

const TENANT_COLS = sql`t.id, t.slug::text AS slug, t.gym_code AS "gymCode", t.name, t.legal_name AS "legalName", t.gstin, t.city,
  t.timezone, t.status, t.lifecycle, t.supported_languages AS languages, sp.code AS "planCode", sp.name AS "planName", ts.status AS "subscriptionStatus",
  ts.trial_ends_at AS "trialEndsAt", COALESCE(mc.member_count, 0)::int AS "memberCount", t.created_at AS "createdAt",
  t.owner_name AS "ownerName", t.owner_email::text AS "ownerEmail", t.owner_phone AS "ownerPhone", t.state_code AS "stateCode"`;

const TENANT_JOINS = sql`
  LEFT JOIN platform.tenant_subscriptions ts ON ts.tenant_id = t.id AND ts.status IN ('TRIAL','ACTIVE','PAST_DUE')
  LEFT JOIN platform.subscription_plans sp ON sp.id = ts.plan_id
  LEFT JOIN platform.tenant_member_counts() mc ON mc.tenant_id = t.id`;

export type TenantRow = Tenant & {
  ownerName: string;
  ownerEmail: string;
  ownerPhone: string | null;
  stateCode: string | null;
  lifecycle: TenantLifecycle | null;
  languages: string[];
};

export const vendorRepo = {
  lockTenant(db: Db, tenantId: string) {
    return db.one(sql`SELECT id FROM platform.tenants WHERE id = $1 FOR UPDATE`, [tenantId]);
  },

  firstOwner(db: Db, tenantId: string) {
    return db.one<{ fullName: string; email: string; phone: string | null; accepted: boolean }>(
      sql`
      SELECT owner_name AS "fullName", owner_email::text AS email, owner_phone AS phone,
        owner_identity_id IS NOT NULL AS accepted FROM platform.tenants WHERE id = $1`,
      [tenantId],
    );
  },

  async updateFirstOwner(db: Db, tenantId: string, owner: { fullName: string; email: string; phone?: string }) {
    const updated = await db.exec(
      sql`UPDATE platform.tenants SET owner_name = $2, owner_email = $3, owner_phone = $4
      WHERE id = $1 AND owner_identity_id IS NULL AND status <> 'ARCHIVED'`,
      [tenantId, owner.fullName, owner.email, owner.phone ?? null],
    );
    if (updated)
      await db.exec(
        sql`UPDATE platform.invitations SET revoked_at = now()
      WHERE tenant_id = $1 AND role_key = 'OWNER' AND revoked_at IS NULL AND consumed_at IS NULL`,
        [tenantId],
      );
    return updated;
  },

  unmetDependencies(db: Db, tenantId: string) {
    return db.many<{ moduleKey: string; requiresKey: string }>(
      sql`
      SELECT module_key AS "moduleKey", requires_key AS "requiresKey" FROM platform.unmet_module_dependencies($1)`,
      [tenantId],
    );
  },

  domain(db: Db, tenantId: string) {
    return db.maybeOne<{
      hostname: string;
      kind: 'SUBDOMAIN' | 'CUSTOM' | 'EMBED';
      verifiedAt: Date | null;
      renewalOwner: string;
      verificationCode: string | null;
    }>(
      sql`
      SELECT hostname::text, kind, verified_at AS "verifiedAt", renewal_owner AS "renewalOwner", verification_code AS "verificationCode"
      FROM platform.tenant_domains WHERE tenant_id = $1 AND is_primary`,
      [tenantId],
    );
  },

  disableOptionalModules(db: Db, tenantId: string) {
    return db.exec(
      sql`INSERT INTO platform.tenant_module_overrides (tenant_id, module_key, state)
      SELECT $1, key, 'DISABLED' FROM platform.module_catalog
      WHERE key NOT IN ('dashboard', 'settings', 'branches', 'staff')`,
      [tenantId],
    );
  },
  listTenants(db: Db, f: { q?: string; status?: string; before?: string; limit?: number }) {
    const ps = new Params();
    const where = ['true'];
    if (f.status) {
      // Older gyms have no lifecycle. Keep the directory aligned with the dashboard totals.
      const status = ps.add(f.status);
      where.push(`(t.status::text = ${status} OR t.lifecycle::text = ${status}
        OR (${status} = 'SETUP' AND t.status IN ('PROVISIONING','PROVISIONING_FAILED'))
        OR (t.lifecycle IS NULL AND (
          (${status} = 'LIVE' AND t.status IN ('TRIAL','ACTIVE','PAST_DUE'))
          OR (${status} = 'PAUSED' AND t.status = 'SUSPENDED')
          OR (${status} = 'CLOSED' AND t.status = 'ARCHIVED')
        )))`);
    }
    if (f.before) where.push(`t.id < ${ps.add(f.before)}::uuid`);
    if (f.q) {
      const like = ps.add(`%${f.q.replace(/[%_\\]/g, '\\$&')}%`);
      where.push(`(t.name ILIKE ${like} OR t.slug ILIKE ${like} OR t.owner_email ILIKE ${like})`);
    }
    const limit = ps.add(f.limit ?? 25);
    return db.many<TenantRow>(
      `SELECT ${TENANT_COLS} FROM platform.tenants t ${TENANT_JOINS} WHERE ${where.join(' AND ')} ORDER BY t.id DESC LIMIT ${limit}`,
      ps.values,
    );
  },

  getTenant(db: Db, id: string) {
    return db.maybeOne<TenantRow>(sql`SELECT ${TENANT_COLS} FROM platform.tenants t ${TENANT_JOINS} WHERE t.id = $1`, [
      id,
    ]);
  },

  async slugOrCodeTaken(db: Db, slug: string, gymCode: string) {
    return db.one<{ slug: boolean; code: boolean }>(
      sql`SELECT EXISTS (SELECT 1 FROM platform.tenants WHERE slug = $1) AS slug,
                 EXISTS (SELECT 1 FROM platform.tenants WHERE gym_code = $2) AS code`,
      [slug, gymCode],
    );
  },

  insertTenant(
    db: Db,
    t: {
      slug: string;
      gymCode: string;
      name: string;
      legalName?: string;
      gstin?: string;
      city?: string;
      stateCode?: string;
      timezone: string;
      ownerName: string;
      ownerEmail: string;
      ownerPhone?: string;
      createdBy: string;
      languages?: string[];
    },
  ) {
    return db.one<{ id: string }>(
      sql`INSERT INTO platform.tenants (slug, gym_code, name, legal_name, gstin, city, state_code, timezone, status, owner_name, owner_email, owner_phone, created_by, lifecycle, supported_languages)
          VALUES ($1, $2, $3, $4, $5, $6, $7, $8, CASE WHEN $13::text[] IS NULL THEN 'PROVISIONING' ELSE 'TRIAL' END, $9, $10, $11, $12,
            CASE WHEN $13::text[] IS NOT NULL THEN 'SETUP' END, COALESCE($13::text[], ARRAY['en'])) RETURNING id`,
      [
        t.slug,
        t.gymCode,
        t.name,
        t.legalName ?? null,
        t.gstin ?? null,
        t.city ?? null,
        t.stateCode ?? null,
        t.timezone,
        t.ownerName,
        t.ownerEmail,
        t.ownerPhone ?? null,
        t.createdBy,
        t.languages ?? null,
      ],
    );
  },

  async updateTenant(db: Db, id: string, patch: { name?: string; legalName?: string; city?: string }) {
    await db.exec(
      sql`UPDATE platform.tenants SET name = COALESCE($2, name), legal_name = COALESCE($3, legal_name), city = COALESCE($4, city) WHERE id = $1`,
      [id, patch.name ?? null, patch.legalName ?? null, patch.city ?? null],
    );
  },

  async setStatus(db: Db, id: string, status: string, reason: string | null) {
    await db.exec(sql`UPDATE platform.tenants SET status = $2, status_reason = $3 WHERE id = $1`, [id, status, reason]);
  },

  async insertDomain(
    db: Db,
    tenantId: string,
    hostname: string,
    kind = 'SUBDOMAIN',
    renewalOwner = 'PLATFORM',
    verificationCode: string | null = null,
  ) {
    await db.exec(
      sql`INSERT INTO platform.tenant_domains (tenant_id, hostname, kind, verified_at, is_primary, renewal_owner, verification_code)
          VALUES ($1, $2, $3, CASE WHEN $3 = 'SUBDOMAIN' THEN now() END, true, $4, $5)`,
      [tenantId, hostname, kind, renewalOwner, verificationCode],
    );
  },

  async insertDbConfig(db: Db, tenantId: string) {
    await db.exec(sql`INSERT INTO platform.tenant_database_configs (tenant_id) VALUES ($1) ON CONFLICT DO NOTHING`, [
      tenantId,
    ]);
  },

  planByCode(db: Db, code: string) {
    return db.maybeOne<{ id: string; code: string; name: string }>(
      sql`SELECT id, code, name FROM platform.subscription_plans WHERE code = $1`,
      [code],
    );
  },

  async endLiveSubscription(db: Db, tenantId: string) {
    await db.exec(
      sql`UPDATE platform.tenant_subscriptions SET status = 'CANCELLED' WHERE tenant_id = $1 AND status IN ('TRIAL','ACTIVE','PAST_DUE')`,
      [tenantId],
    );
  },

  async insertSubscription(
    db: Db,
    s: {
      tenantId: string;
      planId: string;
      status: 'TRIAL' | 'ACTIVE';
      start: string;
      end: string;
      trialEndsAt: string | null;
    },
  ) {
    await db.exec(
      sql`INSERT INTO platform.tenant_subscriptions (tenant_id, plan_id, status, current_period_start, current_period_end, trial_ends_at)
          VALUES ($1, $2, $3, $4, $5, $6)`,
      [s.tenantId, s.planId, s.status, s.start, s.end, s.trialEndsAt],
    );
  },

  liveSubscription(db: Db, tenantId: string) {
    return db.maybeOne<{ status: string; trialEndsAt: string | null }>(
      sql`SELECT status, trial_ends_at AS "trialEndsAt" FROM platform.tenant_subscriptions WHERE tenant_id = $1 AND status IN ('TRIAL','ACTIVE','PAST_DUE')`,
      [tenantId],
    );
  },

  async upsertModuleOverride(db: Db, tenantId: string, key: string, state: string) {
    await db.exec(
      sql`INSERT INTO platform.tenant_module_overrides (tenant_id, module_key, state) VALUES ($1, $2, $3)
          ON CONFLICT (tenant_id, module_key) DO UPDATE SET state = EXCLUDED.state, updated_at = now()`,
      [tenantId, key, state],
    );
  },

  async deleteModuleOverride(db: Db, tenantId: string, key: string) {
    await db.exec(sql`DELETE FROM platform.tenant_module_overrides WHERE tenant_id = $1 AND module_key = $2`, [
      tenantId,
      key,
    ]);
  },

  invitations(db: Db, tenantId: string) {
    return db.many<{
      id: string;
      email: string;
      expiresAt: string;
      consumedAt: string | null;
      revokedAt: string | null;
      createdAt: string;
    }>(
      sql`SELECT id, email::text AS email, expires_at AS "expiresAt", consumed_at AS "consumedAt", revoked_at AS "revokedAt", created_at AS "createdAt"
          FROM platform.invitations WHERE tenant_id = $1 AND role_key = 'OWNER' ORDER BY created_at DESC LIMIT 20`,
      [tenantId],
    );
  },

  provisioning(db: Db, tenantId: string) {
    return db.many<{ step: string; status: string; attempts: number; lastError: string | null; updatedAt: string }>(
      sql`SELECT step, status, attempts, last_error AS "lastError", updated_at AS "updatedAt"
          FROM platform.provisioning_jobs WHERE tenant_id = $1 ORDER BY created_at`,
      [tenantId],
    );
  },

  async upsertProvisioningStep(db: Db, tenantId: string, step: string, status: string, error: string | null = null) {
    await db.exec(
      sql`INSERT INTO platform.provisioning_jobs (tenant_id, step, status, attempts, last_error) VALUES ($1, $2, $3, CASE WHEN $3 = 'RUNNING' THEN 1 ELSE 0 END, $4)
          ON CONFLICT (tenant_id, step) DO UPDATE SET status = EXCLUDED.status, last_error = EXCLUDED.last_error,
            attempts = platform.provisioning_jobs.attempts + CASE WHEN EXCLUDED.status = 'RUNNING' THEN 1 ELSE 0 END`,
      [tenantId, step, status, error],
    );
  },

  plans(db: Db) {
    return db.many<SubscriptionPlan>(
      sql`SELECT p.id, p.code, p.name, p.price_paise AS "pricePaise", p.interval,
                 COALESCE((SELECT array_agg(pm.module_key ORDER BY pm.module_key) FROM platform.plan_modules pm WHERE pm.plan_id = p.id), '{}') AS modules,
                 COALESCE((SELECT jsonb_object_agg(pl.limit_key, pl.value) FROM platform.plan_limits pl WHERE pl.plan_id = p.id), '{}') AS limits
          FROM platform.subscription_plans p ORDER BY p.sort_order`,
    );
  },

  auditLogs(db: Db, f: { tenantId?: string; limit: number; before?: number }) {
    return db.many<AuditLog>(
      sql`SELECT id, tenant_id AS "tenantId", actor_type AS "actorType", actor_id AS "actorId", action,
                 entity_type AS "entityType", entity_id AS "entityId", created_at AS "createdAt"
          FROM platform.audit_logs
          WHERE ($1::uuid IS NULL OR tenant_id = $1) AND ($3::bigint IS NULL OR id < $3)
          ORDER BY id DESC LIMIT $2`,
      [f.tenantId ?? null, f.limit, f.before ?? null],
    );
  },

  stats(db: Db) {
    return db.one<{
      total: number;
      active: number;
      trial: number;
      suspended: number;
      members: number;
      mrrPaise: number;
    }>(
      sql`SELECT count(*)::int AS total,
                 count(*) FILTER (WHERE t.status = 'ACTIVE')::int AS active,
                 count(*) FILTER (WHERE t.status = 'TRIAL')::int AS trial,
                 count(*) FILTER (WHERE t.status = 'SUSPENDED')::int AS suspended,
                 COALESCE((SELECT sum(member_count) FROM platform.tenant_member_counts()), 0)::int AS members,
                 COALESCE((SELECT sum(sp.price_paise) FROM platform.tenant_subscriptions ts
                           JOIN platform.subscription_plans sp ON sp.id = ts.plan_id
                           WHERE ts.status = 'ACTIVE'), 0)::bigint AS "mrrPaise"
          FROM platform.tenants t WHERE t.status <> 'ARCHIVED'`,
    );
  },
};
