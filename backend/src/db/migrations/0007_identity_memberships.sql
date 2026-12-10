-- 0007 – Which tenants does a login (identity) belong to?
-- Needed at login time, before a tenant is chosen, so RLS would hide the rows.
-- SECURITY DEFINER (runs as gymos_owner) and returns only ids/kind/status for ONE identity.

CREATE OR REPLACE FUNCTION platform.identity_memberships(p_identity_id uuid)
RETURNS TABLE (tenant_id uuid, user_id uuid, kind text, status text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, gym AS $$
  SELECT u.tenant_id, u.id, u.kind, u.status FROM gym.users u WHERE u.identity_id = p_identity_id
$$;
REVOKE ALL ON FUNCTION platform.identity_memberships(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION platform.identity_memberships(uuid) TO gymos_app;
