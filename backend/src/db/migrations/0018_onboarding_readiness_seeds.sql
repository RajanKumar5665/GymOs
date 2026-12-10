ALTER TABLE platform.tenant_readiness
  ALTER COLUMN evidence DROP NOT NULL,
  ALTER COLUMN verified_by DROP NOT NULL,
  ALTER COLUMN verified_at DROP NOT NULL,
  ALTER COLUMN verified_at DROP DEFAULT,
  ADD CONSTRAINT tenant_readiness_evidence_complete CHECK (
    num_nonnulls(evidence, verified_by, verified_at) IN (0, 3)
  );

CREATE FUNCTION platform.seed_readiness_checks() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  INSERT INTO platform.tenant_readiness (tenant_id, check_code)
  VALUES (NEW.id, 'RESTORE'), (NEW.id, 'HANDOVER');
  RETURN NEW;
END $$;
CREATE TRIGGER seed_readiness_checks AFTER INSERT ON platform.tenants
FOR EACH ROW WHEN (NEW.lifecycle IS NOT NULL) EXECUTE FUNCTION platform.seed_readiness_checks();

INSERT INTO platform.tenant_readiness (tenant_id, check_code)
SELECT id, code FROM platform.tenants CROSS JOIN (VALUES ('RESTORE'), ('HANDOVER')) AS checks(code)
WHERE lifecycle IS NOT NULL ON CONFLICT DO NOTHING;

CREATE OR REPLACE FUNCTION platform.enforce_tenant_lifecycle() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF NEW.lifecycle IS NOT DISTINCT FROM OLD.lifecycle THEN RETURN NEW; END IF;
  IF NEW.lifecycle IS NULL OR NOT COALESCE(CASE OLD.lifecycle
    WHEN 'SETUP' THEN NEW.lifecycle IN ('TEST', 'CLOSED')
    WHEN 'TEST' THEN NEW.lifecycle IN ('LIVE', 'PAUSED', 'CLOSED')
    WHEN 'LIVE' THEN NEW.lifecycle IN ('PAUSED', 'CLOSED')
    WHEN 'PAUSED' THEN NEW.lifecycle IN ('LIVE', 'TEST', 'CLOSED')
    ELSE false END, false)
  THEN RAISE EXCEPTION 'Invalid tenant lifecycle transition' USING ERRCODE = '23514'; END IF;
  IF NEW.lifecycle IN ('TEST', 'LIVE') AND NOT EXISTS (
    SELECT 1 FROM platform.tenant_domains
    WHERE tenant_id = NEW.id AND is_primary AND (kind = 'SUBDOMAIN' OR verified_at IS NOT NULL)
  ) THEN RAISE EXCEPTION 'Verify the primary domain' USING ERRCODE = '23514'; END IF;
  IF NEW.lifecycle = 'PAUSED' AND length(trim(COALESCE(NEW.status_reason, ''))) < 3
  THEN RAISE EXCEPTION 'A pause reason is required' USING ERRCODE = '23514'; END IF;
  IF NEW.lifecycle = 'LIVE' AND (NEW.owner_identity_id IS NULL OR NEW.first_owner_login_at IS NULL OR (
    SELECT count(*) FROM platform.tenant_readiness WHERE tenant_id = NEW.id AND verified_at IS NOT NULL
  ) <> 2) THEN RAISE EXCEPTION 'Complete owner access, restore and handover checks' USING ERRCODE = '23514'; END IF;
  RETURN NEW;
END $$;
