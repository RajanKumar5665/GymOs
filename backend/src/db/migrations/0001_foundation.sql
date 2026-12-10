-- 0001 – schemas, extensions, helper functions, default grants.
-- Runs as gymos_owner (database owner, BYPASSRLS). Runtime role is gymos_app (NO BYPASSRLS).

CREATE EXTENSION IF NOT EXISTS citext;
CREATE EXTENSION IF NOT EXISTS pg_trgm;

CREATE SCHEMA IF NOT EXISTS platform;
CREATE SCHEMA IF NOT EXISTS gym;

GRANT USAGE ON SCHEMA platform TO gymos_app;
GRANT USAGE ON SCHEMA gym TO gymos_app;

-- Every table created by gymos_owner in these schemas is usable by the app role.
ALTER DEFAULT PRIVILEGES FOR ROLE gymos_owner IN SCHEMA platform
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO gymos_app;
ALTER DEFAULT PRIVILEGES FOR ROLE gymos_owner IN SCHEMA gym
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO gymos_app;
ALTER DEFAULT PRIVILEGES FOR ROLE gymos_owner IN SCHEMA platform
  GRANT USAGE, SELECT ON SEQUENCES TO gymos_app;
ALTER DEFAULT PRIVILEGES FOR ROLE gymos_owner IN SCHEMA gym
  GRANT USAGE, SELECT ON SEQUENCES TO gymos_app;

-- updated_at trigger
CREATE OR REPLACE FUNCTION platform.touch_updated_at() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END $$;

-- Current tenant for RLS. Throws if app.tenant_id was never set in this session,
-- and fails the uuid cast if it is empty → queries outside withTenant() fail closed.
CREATE OR REPLACE FUNCTION gym.current_tenant() RETURNS uuid
LANGUAGE sql STABLE AS $$ SELECT current_setting('app.tenant_id')::uuid $$;

-- Call for EVERY new gym.* table: enables + forces RLS with the tenant policy.
CREATE OR REPLACE FUNCTION gym.enable_tenant_rls(tbl text) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE format('ALTER TABLE gym.%I ENABLE ROW LEVEL SECURITY', tbl);
  EXECUTE format('ALTER TABLE gym.%I FORCE ROW LEVEL SECURITY', tbl);
  EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON gym.%I', tbl);
  EXECUTE format(
    'CREATE POLICY tenant_isolation ON gym.%I USING (tenant_id = gym.current_tenant()) WITH CHECK (tenant_id = gym.current_tenant())',
    tbl);
END $$;

-- Attach the updated_at trigger to a table.
CREATE OR REPLACE FUNCTION platform.add_touch_trigger(schema_name text, tbl text) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE format('DROP TRIGGER IF EXISTS touch_updated_at ON %I.%I', schema_name, tbl);
  EXECUTE format('CREATE TRIGGER touch_updated_at BEFORE UPDATE ON %I.%I FOR EACH ROW EXECUTE FUNCTION platform.touch_updated_at()', schema_name, tbl);
END $$;
