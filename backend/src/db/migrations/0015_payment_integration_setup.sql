ALTER TABLE platform.integration_credentials
  ADD COLUMN tested_at timestamptz,
  ADD COLUMN test_result text CHECK (test_result IN ('ACCEPTED','REJECTED'));

CREATE TABLE platform.tenant_payment_settings (
  tenant_id uuid PRIMARY KEY REFERENCES platform.tenants(id),
  is_enabled boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now()
);
SELECT platform.add_touch_trigger('platform', 'tenant_payment_settings');

CREATE FUNCTION platform.require_verified_payments() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF NEW.lifecycle = 'LIVE' AND NEW.lifecycle IS DISTINCT FROM OLD.lifecycle AND EXISTS (
    SELECT 1 FROM platform.tenant_payment_settings AS p WHERE p.tenant_id = NEW.id AND p.is_enabled
      AND NOT EXISTS (
        SELECT 1 FROM platform.integration_credentials AS c WHERE c.tenant_id = p.tenant_id
          AND c.provider = 'RAZORPAY' AND c.test_result = 'ACCEPTED'
      )
  ) THEN RAISE EXCEPTION 'Verify the enabled payment provider' USING ERRCODE = '23514'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER require_verified_payments BEFORE UPDATE OF lifecycle ON platform.tenants
FOR EACH ROW EXECUTE FUNCTION platform.require_verified_payments();
