-- The control plane routes all tenant transactions using these records.
CREATE TABLE platform.residency_store (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  store_id uuid NOT NULL DEFAULT uuidv7() UNIQUE,
  dedicated_tenant_id uuid
);
INSERT INTO platform.residency_store DEFAULT VALUES;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON platform.residency_store FROM gymos_app;

ALTER TABLE platform.tenant_database_configs ADD COLUMN store_id uuid;
CREATE UNIQUE INDEX tenant_database_configs_dedicated_store ON platform.tenant_database_configs(store_id)
  WHERE mode = 'DEDICATED' AND store_id IS NOT NULL;

CREATE TABLE platform.tenant_database_moves (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id uuid NOT NULL REFERENCES platform.tenants(id),
  actor_id uuid NOT NULL REFERENCES platform.vendor_admins(id),
  reason text NOT NULL CHECK (length(trim(reason)) BETWEEN 3 AND 500),
  from_mode text NOT NULL CHECK (from_mode IN ('SHARED','DEDICATED')),
  to_mode text NOT NULL CHECK (to_mode IN ('SHARED','DEDICATED')),
  from_ref text,
  from_store_id uuid,
  to_ref text,
  state text NOT NULL DEFAULT 'QUEUED' CHECK (state IN ('QUEUED','COPYING','COMPLETE','FAILED')),
  verification jsonb,
  failure text,
  repair boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz
);
CREATE UNIQUE INDEX tenant_database_moves_active ON platform.tenant_database_moves(tenant_id)
  WHERE state IN ('QUEUED','COPYING');
CREATE INDEX tenant_database_moves_history ON platform.tenant_database_moves(tenant_id, id DESC);
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON platform.tenant_database_moves FROM gymos_app;

CREATE TABLE platform.dedicated_identity_links (
  tenant_id uuid NOT NULL REFERENCES platform.tenants(id),
  identity_id uuid NOT NULL REFERENCES platform.identities(id),
  user_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('MEMBER','STAFF')),
  status text NOT NULL CHECK (status IN ('INVITED','ACTIVE','DISABLED')),
  changed_at timestamptz NOT NULL,
  PRIMARY KEY (tenant_id, identity_id, kind)
);
CREATE INDEX dedicated_identity_links_identity ON platform.dedicated_identity_links(identity_id);

CREATE OR REPLACE FUNCTION platform.identity_memberships(p_identity_id uuid)
RETURNS TABLE (tenant_id uuid, user_id uuid, kind text, status text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT u.tenant_id, u.id, u.kind, u.status FROM gym.users u
  WHERE u.identity_id = p_identity_id AND NOT EXISTS (
    SELECT FROM platform.tenant_database_configs c WHERE c.tenant_id = u.tenant_id AND c.mode = 'DEDICATED'
  )
  UNION ALL
  SELECT u.tenant_id, u.user_id, u.kind, u.status FROM platform.dedicated_identity_links u
  JOIN platform.tenant_database_configs c ON c.tenant_id = u.tenant_id AND c.mode = 'DEDICATED'
  WHERE u.identity_id = p_identity_id
$$;

CREATE OR REPLACE FUNCTION platform.find_kiosk_by_token(p_token_hash text)
RETURNS TABLE (kiosk_id uuid, tenant_id uuid, branch_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT k.id, k.tenant_id, k.branch_id FROM gym.kiosk_devices k
  WHERE k.token_hash = p_token_hash AND k.revoked_at IS NULL AND NOT EXISTS (
    SELECT FROM platform.tenant_database_configs c WHERE c.tenant_id = k.tenant_id AND c.mode = 'DEDICATED'
  )
$$;
CREATE OR REPLACE FUNCTION platform.find_kiosk_by_pairing_code(p_code text)
RETURNS TABLE (kiosk_id uuid, tenant_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT k.id, k.tenant_id FROM gym.kiosk_devices k
  WHERE k.pairing_code = p_code AND k.pairing_expires_at > now() AND k.revoked_at IS NULL AND NOT EXISTS (
    SELECT FROM platform.tenant_database_configs c WHERE c.tenant_id = k.tenant_id AND c.mode = 'DEDICATED'
  )
$$;

CREATE TABLE gym.residency_outbox (
  tenant_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT uuidv7(),
  kind text NOT NULL CHECK (kind IN ('AUDIT','JOB','IDENTITY')),
  payload jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id)
);
SELECT gym.enable_tenant_rls('residency_outbox');
CREATE TABLE platform.residency_receipts (
  tenant_id uuid NOT NULL,
  event_id uuid NOT NULL,
  PRIMARY KEY (tenant_id, event_id)
);

CREATE FUNCTION gym.queue_identity_route() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF current_setting('app.dedicated_store', true) = 'true' THEN
    INSERT INTO gym.residency_outbox (tenant_id, kind, payload)
    VALUES (NEW.tenant_id, 'IDENTITY', jsonb_build_object(
      'identityId', NEW.identity_id, 'userId', NEW.id, 'kind', NEW.kind, 'status', NEW.status, 'changedAt', NEW.updated_at));
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER queue_identity_route AFTER INSERT OR UPDATE ON gym.users
FOR EACH ROW EXECUTE FUNCTION gym.queue_identity_route();

ALTER TABLE gym.members ALTER CONSTRAINT members_tenant_id_referred_by_member_id_fkey DEFERRABLE;

-- A controlled copy preserves historical rows while normal writes enforce active selections.
ALTER FUNCTION platform.enforce_master_code() RENAME TO enforce_master_code_original;
CREATE FUNCTION platform.prevent_master_deletion() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF current_user = 'gymos_owner' AND current_setting('app.residency_copy', true) = 'true' THEN RETURN OLD; END IF;
  RAISE EXCEPTION 'Deactivate a master value instead of deleting it' USING ERRCODE = '23514';
END $$;
DROP TRIGGER guard_master_values ON gym.master_values;
CREATE TRIGGER guard_master_values BEFORE INSERT OR UPDATE ON gym.master_values
FOR EACH ROW EXECUTE FUNCTION platform.enforce_master_code_original();
CREATE TRIGGER prevent_master_value_deletion BEFORE DELETE ON gym.master_values
FOR EACH ROW EXECUTE FUNCTION platform.prevent_master_deletion();

CREATE OR REPLACE FUNCTION gym.enforce_active_member_source() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF current_user = 'gymos_owner' AND current_setting('app.residency_copy', true) = 'true' THEN RETURN NEW; END IF;
  IF NEW.source IS NULL OR (TG_OP = 'UPDATE' AND NEW.source IS NOT DISTINCT FROM OLD.source) THEN RETURN NEW; END IF;
  IF NOT EXISTS (
    SELECT 1 FROM gym.master_values
    WHERE tenant_id = NEW.tenant_id AND list_code = 'MEMBER_SOURCE' AND code = NEW.source AND is_active
    FOR SHARE
  ) THEN RAISE EXCEPTION 'Choose an active member source' USING ERRCODE = '23514', CONSTRAINT = 'members_source_active';
  END IF;
  RETURN NEW;
END $$;

CREATE FUNCTION platform.grant_residency_runtime() RETURNS void
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'gymos_vendor') THEN
    REVOKE INSERT, UPDATE ON platform.tenant_database_moves FROM gymos_app;
    GRANT SELECT ON platform.residency_store TO gymos_vendor;
    GRANT SELECT, INSERT, UPDATE ON platform.tenant_database_moves, platform.dedicated_identity_links TO gymos_vendor;
    GRANT DELETE ON platform.dedicated_identity_links TO gymos_vendor;
  ELSE
    -- Single-login development installs use the application connection for the vendor console.
    GRANT INSERT, UPDATE ON platform.tenant_database_moves TO gymos_app;
  END IF;
END $$;
REVOKE ALL ON FUNCTION platform.grant_residency_runtime() FROM PUBLIC;
SELECT platform.grant_residency_runtime();
