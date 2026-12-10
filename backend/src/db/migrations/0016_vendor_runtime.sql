CREATE FUNCTION platform.grant_vendor_runtime() RETURNS void
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'gymos_vendor') THEN RETURN; END IF;

  GRANT USAGE ON SCHEMA platform, gym TO gymos_vendor;
  GRANT SELECT, INSERT, UPDATE ON platform.vendor_admins, platform.sessions, platform.tenants,
    platform.tenant_domains, platform.tenant_database_configs, platform.tenant_subscriptions,
    platform.tenant_module_overrides, platform.invitations, platform.provisioning_jobs,
    platform.tenant_readiness, platform.jobs, platform.audit_logs, platform.master_templates,
    platform.integration_credentials, platform.tenant_payment_settings TO gymos_vendor;
  GRANT DELETE ON platform.tenant_module_overrides TO gymos_vendor;
  GRANT SELECT ON platform.subscription_plans, platform.plan_modules, platform.plan_limits,
    platform.module_catalog, platform.module_dependencies, platform.master_lists,
    platform.master_engine_codes TO gymos_vendor;
  GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA platform TO gymos_vendor;
  GRANT EXECUTE ON FUNCTION platform.tenant_member_counts() TO gymos_vendor;
  GRANT SELECT, INSERT, UPDATE ON gym.settings, gym.branches, gym.roles, gym.role_permissions,
    gym.membership_plans, gym.automation_rules, gym.master_values TO gymos_vendor;

  REVOKE INSERT, UPDATE, DELETE ON platform.vendor_admins, platform.tenant_domains,
    platform.tenant_database_configs, platform.tenant_subscriptions, platform.tenant_module_overrides,
    platform.tenant_readiness, platform.master_templates, platform.tenant_payment_settings FROM gymos_app;
  REVOKE INSERT, UPDATE, DELETE ON platform.tenants FROM gymos_app;
  GRANT UPDATE (owner_identity_id, first_owner_login_at) ON platform.tenants TO gymos_app;
  REVOKE SELECT ON platform.vendor_admins FROM gymos_app;

  ALTER TABLE platform.sessions ENABLE ROW LEVEL SECURITY;
  ALTER TABLE platform.sessions FORCE ROW LEVEL SECURITY;
  DROP POLICY IF EXISTS tenant_portal_sessions ON platform.sessions;
  DROP POLICY IF EXISTS vendor_portal_sessions ON platform.sessions;
  CREATE POLICY tenant_portal_sessions ON platform.sessions TO gymos_app
    USING (portal <> 'VENDOR') WITH CHECK (portal <> 'VENDOR');
  CREATE POLICY vendor_portal_sessions ON platform.sessions TO gymos_vendor
    USING (portal = 'VENDOR') WITH CHECK (portal = 'VENDOR');
END $$;
REVOKE ALL ON FUNCTION platform.grant_vendor_runtime() FROM PUBLIC;
SELECT platform.grant_vendor_runtime();
