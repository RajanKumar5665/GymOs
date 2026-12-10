/**
 * Module entitlements + plan limits.
 * Effective module state = catalog COMING_SOON → COMING_SOON; vendor override; else plan.
 */
import { MODULES, type LimitKey, type ModuleKey, type ModuleState, type ErrorCode } from '@gymos/shared';
import { platformDb, sql, type Db } from '../../db/sql';
import { TtlCache } from '../../lib/cache';
import { AppError } from '../../lib/errors';

interface ModuleRow {
  key: ModuleKey;
  name: string;
  releaseState: 'GA' | 'BETA' | 'COMING_SOON' | 'DEPRECATED';
  inPlan: boolean;
  override: 'ENABLED' | 'DISABLED' | null;
}

export interface ModuleEntitlement extends ModuleRow {
  effective: ModuleState;
}

const moduleCache = new TtlCache<ModuleEntitlement[]>(30_000);
const limitCache = new TtlCache<Record<string, number>>(30_000);

function effectiveState(r: ModuleRow): ModuleState {
  if (r.releaseState === 'COMING_SOON') return 'COMING_SOON';
  if (r.releaseState === 'DEPRECATED') return 'DISABLED';
  if (r.override) return r.override;
  return r.inPlan ? 'ENABLED' : 'DISABLED';
}

async function loadModules(db: Db, tenantId: string): Promise<ModuleEntitlement[]> {
  const rows = await db.many<ModuleRow>(
    sql`SELECT mc.key, mc.name, mc.release_state AS "releaseState",
               (pm.module_key IS NOT NULL) AS "inPlan", o.state AS override
        FROM platform.module_catalog mc
        LEFT JOIN platform.tenant_subscriptions ts
               ON ts.tenant_id = $1 AND ts.status IN ('TRIAL','ACTIVE','PAST_DUE')
        LEFT JOIN platform.plan_modules pm ON pm.plan_id = ts.plan_id AND pm.module_key = mc.key
        LEFT JOIN platform.tenant_module_overrides o ON o.tenant_id = $1 AND o.module_key = mc.key
        ORDER BY mc.sort_order`,
    [tenantId],
  );
  return rows.map((r) => ({ ...r, effective: effectiveState(r) }));
}

export const entitlements = {
  /** Full list with plan/override detail (vendor console). */
  list(tenantId: string, db: Db = platformDb()): Promise<ModuleEntitlement[]> {
    return loadModules(db, tenantId);
  },

  async modules(tenantId: string): Promise<Record<ModuleKey, ModuleState>> {
    const list = await moduleCache.getOrLoad(tenantId, () => loadModules(platformDb(), tenantId));
    const out = Object.fromEntries(Object.values(MODULES).map((k) => [k, 'DISABLED'])) as Record<
      ModuleKey,
      ModuleState
    >;
    for (const m of list) out[m.key] = m.effective;
    return out;
  },

  async isEnabled(tenantId: string, key: ModuleKey): Promise<boolean> {
    return (await this.modules(tenantId))[key] === 'ENABLED';
  },

  async limits(tenantId: string): Promise<Record<string, number>> {
    return limitCache.getOrLoad(tenantId, async () => {
      const rows = await platformDb().many<{ key: string; value: number }>(
        sql`SELECT pl.limit_key AS key, COALESCE(o.value, pl.value) AS value
            FROM platform.tenant_subscriptions ts
            JOIN platform.plan_limits pl ON pl.plan_id = ts.plan_id
            LEFT JOIN platform.tenant_limit_overrides o ON o.tenant_id = ts.tenant_id AND o.limit_key = pl.limit_key
            WHERE ts.tenant_id = $1 AND ts.status IN ('TRIAL','ACTIVE','PAST_DUE')
            UNION
            SELECT o.limit_key, o.value FROM platform.tenant_limit_overrides o
            WHERE o.tenant_id = $1
              AND NOT EXISTS (SELECT 1 FROM platform.tenant_subscriptions ts
                              JOIN platform.plan_limits pl ON pl.plan_id = ts.plan_id AND pl.limit_key = o.limit_key
                              WHERE ts.tenant_id = $1 AND ts.status IN ('TRIAL','ACTIVE','PAST_DUE'))`,
        [tenantId],
      );
      return Object.fromEntries(rows.map((r) => [r.key, r.value]));
    });
  },

  /** Throws when `currentCount` already reached the limit. Missing limit = unlimited. */
  async assertLimit(tenantId: string, key: LimitKey, currentCount: number): Promise<void> {
    const limit = (await this.limits(tenantId))[key];
    if (limit === undefined || limit < 0) return;
    if (currentCount >= limit) {
      const code: ErrorCode =
        key === 'max_members'
          ? 'PLAN_LIMIT_MEMBERS'
          : key === 'max_branches'
            ? 'PLAN_LIMIT_BRANCHES'
            : key === 'max_staff'
              ? 'PLAN_LIMIT_STAFF'
              : 'FORBIDDEN';
      throw new AppError(code, `Your plan allows ${limit} – upgrade to add more`, { limit, key });
    }
  },

  invalidate(tenantId: string) {
    moduleCache.delete(tenantId);
    limitCache.delete(tenantId);
  },
};
