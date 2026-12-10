ALTER TABLE platform.residency_store ADD COLUMN manual_copy_enabled boolean NOT NULL DEFAULT false;

CREATE TABLE platform.residency_connections (
  profile text PRIMARY KEY CHECK (profile ~ '^direct-[0-9a-f]{32}$'),
  tenant_id uuid NOT NULL REFERENCES platform.tenants(id),
  label text NOT NULL CHECK (length(trim(label)) BETWEEN 2 AND 80),
  encrypted_url text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX residency_connections_tenant_idx ON platform.residency_connections(tenant_id, created_at);
REVOKE ALL ON platform.residency_connections FROM PUBLIC, gymos_app;
GRANT SELECT ON platform.residency_connections TO gymos_app;
DO $$
BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'gymos_vendor') THEN
    GRANT SELECT, INSERT ON platform.residency_connections TO gymos_vendor;
  ELSE
    GRANT INSERT ON platform.residency_connections TO gymos_app;
  END IF;
END $$;

GRANT SELECT ON public.schema_migrations TO gymos_app;

CREATE OR REPLACE FUNCTION gym.current_tenant() RETURNS uuid
LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT current_setting('app.tenant_id')::uuid WHERE EXISTS (
    SELECT FROM platform.residency_store
    WHERE singleton AND (dedicated_tenant_id IS NULL OR dedicated_tenant_id = current_setting('app.tenant_id')::uuid)
  )
$$;

CREATE FUNCTION platform.copy_manually_prepared_gym(p_tenant uuid, p_action text, p_data jsonb)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  member_columns text;
BEGIN
  IF p_tenant IS DISTINCT FROM gym.current_tenant() OR NOT EXISTS (
    SELECT FROM platform.residency_store WHERE singleton AND manual_copy_enabled AND dedicated_tenant_id = p_tenant
  ) THEN RAISE EXCEPTION 'Database is not prepared for this gym' USING ERRCODE = '42501'; END IF;

  PERFORM set_config('app.residency_copy', 'true', true);
  CASE p_action
    WHEN 'seed' THEN
      INSERT INTO platform.tenants (id, slug, gym_code, name, owner_name, owner_email, status)
      VALUES (p_tenant, p_data->>'slug', p_data->>'gymCode', p_data->>'name',
        p_data->>'ownerName', p_data->>'ownerEmail', 'ACTIVE') ON CONFLICT (id) DO NOTHING;
    WHEN 'clear-master-values' THEN
      DELETE FROM gym.master_values WHERE tenant_id = p_tenant;
    WHEN 'insert-members' THEN
      SELECT string_agg(format('%I', attname), ',' ORDER BY attnum) INTO member_columns
      FROM pg_attribute WHERE attrelid = 'gym.members'::regclass AND attnum > 0
        AND NOT attisdropped AND attgenerated = '' AND attidentity = '';
      EXECUTE format('INSERT INTO gym.members (%s) SELECT %s FROM jsonb_populate_recordset(NULL::gym.members, $2) WHERE tenant_id = $1',
        member_columns, member_columns) USING p_tenant, p_data;
    ELSE RAISE EXCEPTION 'Unsupported copy operation' USING ERRCODE = '22023';
  END CASE;
END $$;
REVOKE ALL ON FUNCTION platform.copy_manually_prepared_gym(uuid,text,jsonb) FROM PUBLIC;

CREATE FUNCTION platform.prepare_dedicated_gym(p_tenant uuid) RETURNS void
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  t record;
  has_other boolean;
BEGIN
  PERFORM 1 FROM platform.residency_store WHERE singleton FOR UPDATE;
  IF EXISTS (SELECT FROM platform.residency_store WHERE singleton AND dedicated_tenant_id <> p_tenant)
    OR EXISTS (SELECT FROM platform.tenants WHERE id <> p_tenant) THEN
    RAISE EXCEPTION 'This database is already associated with another gym';
  END IF;
  FOR t IN SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'gym' AND c.relkind IN ('r','p')
  LOOP
    EXECUTE format('SELECT EXISTS (SELECT FROM gym.%I WHERE tenant_id <> $1)', t.relname)
      INTO has_other USING p_tenant;
    IF has_other THEN RAISE EXCEPTION 'This database contains rows for another gym'; END IF;
  END LOOP;
  UPDATE platform.residency_store SET dedicated_tenant_id = p_tenant, manual_copy_enabled = true WHERE singleton;
  GRANT EXECUTE ON FUNCTION platform.copy_manually_prepared_gym(uuid,text,jsonb) TO gymos_app;
END $$;
REVOKE ALL ON FUNCTION platform.prepare_dedicated_gym(uuid) FROM PUBLIC;
