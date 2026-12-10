/** Cached tenant lookups used on every request (Host → tenant, token → tenant). */
import type { TenantStatus } from '@gymos/shared';
import { platformDb, sql } from '../../db/sql';
import { TtlCache } from '../../lib/cache';

export interface TenantInfo {
  id: string;
  slug: string;
  name: string;
  legalName: string | null;
  gstin: string | null;
  stateCode: string | null;
  status: TenantStatus;
  timezone: string;
  gymCode: string;
  lifecycle: 'SETUP' | 'TEST' | 'LIVE' | 'PAUSED' | 'CLOSED' | null;
}

const COLS = sql`id, slug::text AS slug, name, legal_name AS "legalName", gstin, state_code AS "stateCode",
  status, timezone, lifecycle, gym_code AS "gymCode"`;

const cache = new TtlCache<TenantInfo | null>(30_000);

export const tenantLookup = {
  byHost(hostname: string): Promise<TenantInfo | null> {
    return platformDb().maybeOne<TenantInfo>(
      sql`SELECT ${COLS} FROM platform.tenants
      WHERE id = (SELECT tenant_id FROM platform.tenant_domains WHERE hostname = $1 AND is_primary
        AND (kind = 'SUBDOMAIN' OR verified_at IS NOT NULL))`,
      [hostname],
    );
  },

  primaryDomain(tenantId: string) {
    return platformDb().maybeOne<{ hostname: string; kind: 'SUBDOMAIN' | 'CUSTOM' | 'EMBED'; verifiedAt: Date | null }>(
      sql`SELECT hostname::text, kind, verified_at AS "verifiedAt" FROM platform.tenant_domains WHERE tenant_id = $1 AND is_primary`,
      [tenantId],
    );
  },
  bySlug(slug: string): Promise<TenantInfo | null> {
    return cache.getOrLoad(`slug:${slug.toLowerCase()}`, () =>
      platformDb().maybeOne<TenantInfo>(sql`SELECT ${COLS} FROM platform.tenants WHERE slug = $1`, [slug]),
    );
  },

  byId(id: string): Promise<TenantInfo | null> {
    return cache.getOrLoad(`id:${id}`, () =>
      platformDb().maybeOne<TenantInfo>(sql`SELECT ${COLS} FROM platform.tenants WHERE id = $1`, [id]),
    );
  },

  byGymCode(code: string): Promise<TenantInfo | null> {
    return platformDb().maybeOne<TenantInfo>(sql`SELECT ${COLS} FROM platform.tenants WHERE gym_code = $1`, [
      code.toUpperCase(),
    ]);
  },

  /** Call after any change to a tenant row. */
  invalidate(tenant: { id: string; slug?: string }) {
    cache.delete(`id:${tenant.id}`);
    if (tenant.slug) cache.delete(`slug:${tenant.slug.toLowerCase()}`);
    else cache.clear();
  },
};

export const USABLE_STATUSES: readonly TenantStatus[] = ['TRIAL', 'ACTIVE', 'PAST_DUE', 'SUSPENDED'];
