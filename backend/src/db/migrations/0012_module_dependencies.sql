CREATE TABLE platform.module_dependencies (
  module_key text NOT NULL REFERENCES platform.module_catalog(key),
  requires_key text NOT NULL REFERENCES platform.module_catalog(key),
  PRIMARY KEY (module_key, requires_key),
  CHECK (module_key <> requires_key)
);
REVOKE INSERT, UPDATE, DELETE ON platform.module_dependencies FROM gymos_app;
INSERT INTO platform.module_dependencies (module_key, requires_key) VALUES
  ('memberships', 'members'), ('billing', 'members'), ('attendance', 'members'),
  ('progress', 'members'), ('automations', 'memberships'), ('online_payments', 'billing');

CREATE FUNCTION platform.unmet_module_dependencies(tenant uuid)
RETURNS TABLE (module_key text, requires_key text)
LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  WITH enabled AS (
    SELECT m.key
    FROM platform.module_catalog AS m
    LEFT JOIN platform.tenant_subscriptions AS s ON s.tenant_id = tenant AND s.status IN ('TRIAL', 'ACTIVE', 'PAST_DUE')
    LEFT JOIN platform.plan_modules AS p ON p.plan_id = s.plan_id AND p.module_key = m.key
    LEFT JOIN platform.tenant_module_overrides AS o ON o.tenant_id = tenant AND o.module_key = m.key
    WHERE m.release_state IN ('GA','BETA') AND COALESCE(o.state = 'ENABLED', p.module_key IS NOT NULL)
  )
  SELECT d.module_key, d.requires_key
  FROM platform.module_dependencies AS d
  JOIN enabled AS m ON m.key = d.module_key
  WHERE NOT EXISTS (SELECT 1 FROM enabled AS r WHERE r.key = d.requires_key)
  AND EXISTS (SELECT 1 FROM platform.tenants WHERE id = tenant AND lifecycle IS NOT NULL)
$$;

CREATE FUNCTION platform.enforce_module_dependencies() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM platform.unmet_module_dependencies(COALESCE(NEW.tenant_id, OLD.tenant_id))) THEN
    RAISE EXCEPTION 'An enabled module is missing a prerequisite' USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END $$;

CREATE CONSTRAINT TRIGGER enforce_override_dependencies AFTER INSERT OR UPDATE OR DELETE ON platform.tenant_module_overrides
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION platform.enforce_module_dependencies();
CREATE CONSTRAINT TRIGGER enforce_subscription_dependencies AFTER INSERT OR UPDATE OR DELETE ON platform.tenant_subscriptions
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION platform.enforce_module_dependencies();
