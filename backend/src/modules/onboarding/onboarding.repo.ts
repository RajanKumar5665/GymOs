import type { TenantLifecycle } from '@gymos/shared';
import { sql, type Db } from '../../db/sql';

export interface ReadinessRow {
  id: string;
  lifecycle: TenantLifecycle | null;
  revision: number;
  reason: string | null;
  ownerAccepted: boolean;
  ownerSignedIn: boolean;
  legalNameRecorded: boolean;
  ownerMobileRecorded: boolean;
  hostname: string;
  kind: 'SUBDOMAIN' | 'CUSTOM' | 'EMBED';
  domainVerified: boolean;
  verificationCode: string | null;
}
export type ManualCheck = 'RESTORE' | 'HANDOVER';

export const onboardingRepo = {
  dashboard: (db: Db) =>
    db.one<{ total: number; setup: number; test: number; live: number; paused: number; closed: number }>(sql`
    SELECT count(*)::int AS total,
      count(*) FILTER (WHERE lifecycle = 'SETUP' OR status IN ('PROVISIONING','PROVISIONING_FAILED'))::int AS setup,
      count(*) FILTER (WHERE lifecycle = 'TEST')::int AS test,
      count(*) FILTER (WHERE lifecycle = 'LIVE' OR (lifecycle IS NULL AND status IN ('TRIAL','ACTIVE','PAST_DUE')))::int AS live,
      count(*) FILTER (WHERE lifecycle = 'PAUSED' OR (lifecycle IS NULL AND status = 'SUSPENDED'))::int AS paused,
      count(*) FILTER (WHERE lifecycle = 'CLOSED' OR (lifecycle IS NULL AND status = 'ARCHIVED'))::int AS closed
    FROM platform.tenants`),
  lock: (db: Db, id: string) => db.one(sql`SELECT id FROM platform.tenants WHERE id = $1 FOR UPDATE`, [id]),
  state: (db: Db, id: string) =>
    db.one<ReadinessRow>(
      sql`
    SELECT t.id, t.lifecycle, t.onboarding_revision AS revision, t.status_reason AS reason,
      t.owner_identity_id IS NOT NULL AS "ownerAccepted", t.first_owner_login_at IS NOT NULL AS "ownerSignedIn",
      NULLIF(trim(t.legal_name), '') IS NOT NULL AS "legalNameRecorded", t.owner_phone IS NOT NULL AS "ownerMobileRecorded",
      d.hostname::text, d.kind, (d.kind = 'SUBDOMAIN' OR d.verified_at IS NOT NULL) AS "domainVerified",
      d.verification_code AS "verificationCode"
    FROM platform.tenants AS t JOIN platform.tenant_domains AS d ON d.tenant_id = t.id AND d.is_primary
    WHERE t.id = $1`,
      [id],
    ),
  manual: (db: Db, id: string) =>
    db.many<{ code: ManualCheck; evidence: string; verifiedAt: Date }>(
      sql`
    SELECT check_code AS code, evidence, verified_at AS "verifiedAt" FROM platform.tenant_readiness
    WHERE tenant_id = $1 AND verified_at IS NOT NULL`,
      [id],
    ),
  record: (db: Db, id: string, code: ManualCheck, evidence: string, actorId: string) =>
    db.exec(
      sql`
    INSERT INTO platform.tenant_readiness (tenant_id, check_code, evidence, verified_by, verified_at)
    VALUES ($1, $2, $3, $4, now())
    ON CONFLICT (tenant_id, check_code) DO UPDATE SET evidence = EXCLUDED.evidence, verified_by = EXCLUDED.verified_by, verified_at = EXCLUDED.verified_at`,
      [id, code, evidence, actorId],
    ),
  verifyDomain: (db: Db, id: string, hostname: string, code: string) =>
    db.exec(
      sql`
    UPDATE platform.tenant_domains SET verified_at = now()
    WHERE tenant_id = $1 AND hostname = $2 AND verification_code = $3 AND is_primary`,
      [id, hostname, code],
    ),
  transition: (db: Db, id: string, revision: number, status: TenantLifecycle, reason: string | null) =>
    db.exec(
      sql`
    UPDATE platform.tenants
    SET lifecycle = $3, status_reason = $4, onboarding_revision = onboarding_revision + 1,
      status = CASE $3 WHEN 'CLOSED' THEN 'ARCHIVED' WHEN 'PAUSED' THEN 'SUSPENDED' WHEN 'TEST' THEN 'TRIAL' ELSE 'ACTIVE' END
    WHERE id = $1 AND onboarding_revision = $2`,
      [id, revision, status, reason],
    ),
};
