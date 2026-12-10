ALTER TABLE platform.tenant_domains DROP CONSTRAINT tenant_domains_kind_check;
ALTER TABLE platform.tenant_domains ADD CONSTRAINT tenant_domains_kind_check CHECK (kind IN ('SUBDOMAIN', 'CUSTOM', 'EMBED'));
ALTER TABLE platform.tenant_domains ADD COLUMN renewal_owner text NOT NULL DEFAULT 'PLATFORM'
  CHECK (renewal_owner IN ('PLATFORM', 'TENANT'));
ALTER TABLE platform.tenant_domains ADD COLUMN verification_code text;
CREATE UNIQUE INDEX tenant_domains_primary_idx ON platform.tenant_domains (tenant_id) WHERE is_primary;

ALTER TABLE platform.tenants
  ADD COLUMN lifecycle text CHECK (lifecycle IN ('SETUP', 'TEST', 'LIVE', 'PAUSED', 'CLOSED')),
  ADD COLUMN onboarding_revision int NOT NULL DEFAULT 0,
  ADD COLUMN first_owner_login_at timestamptz,
  ADD COLUMN supported_languages text[] NOT NULL DEFAULT ARRAY['en']::text[]
    CHECK (cardinality(supported_languages) > 0 AND supported_languages <@ ARRAY['en','hi']::text[]);

CREATE TABLE platform.tenant_readiness (
  tenant_id uuid NOT NULL REFERENCES platform.tenants(id),
  check_code text NOT NULL CHECK (check_code IN ('RESTORE', 'HANDOVER')),
  evidence text NOT NULL CHECK (length(trim(evidence)) BETWEEN 5 AND 500),
  verified_by uuid NOT NULL REFERENCES platform.vendor_admins(id),
  verified_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, check_code)
);

CREATE FUNCTION platform.enforce_tenant_lifecycle() RETURNS trigger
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
    SELECT count(*) FROM platform.tenant_readiness WHERE tenant_id = NEW.id
  ) <> 2) THEN RAISE EXCEPTION 'Complete owner access, restore and handover checks' USING ERRCODE = '23514'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER enforce_tenant_lifecycle BEFORE UPDATE OF lifecycle ON platform.tenants
FOR EACH ROW EXECUTE FUNCTION platform.enforce_tenant_lifecycle();
