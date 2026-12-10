CREATE TABLE platform.master_lists (
  code text PRIMARY KEY CHECK (code ~ '^[A-Z][A-Z0-9_]{1,39}$'),
  name_en text NOT NULL,
  name_hi text,
  engine_backed boolean NOT NULL DEFAULT false
);

CREATE TABLE platform.master_engine_codes (
  list_code text NOT NULL REFERENCES platform.master_lists(code),
  code text NOT NULL,
  PRIMARY KEY (list_code, code)
);
REVOKE INSERT, UPDATE, DELETE ON platform.master_lists, platform.master_engine_codes FROM gymos_app;

CREATE TABLE platform.master_templates (
  list_code text NOT NULL REFERENCES platform.master_lists(code),
  code text NOT NULL CHECK (code ~ '^[A-Z][A-Z0-9_]{1,39}$'),
  labels jsonb NOT NULL CHECK (jsonb_typeof(labels) = 'object' AND length(trim(labels ->> 'en')) > 0 AND labels ? 'en'),
  sort_order int NOT NULL DEFAULT 100 CHECK (sort_order >= 0),
  is_active boolean NOT NULL DEFAULT true,
  metadata jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(metadata) = 'object'),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (list_code, code)
);
SELECT platform.add_touch_trigger('platform', 'master_templates');

CREATE TABLE gym.master_values (
  id uuid NOT NULL DEFAULT uuidv7(),
  tenant_id uuid NOT NULL REFERENCES platform.tenants(id),
  list_code text NOT NULL REFERENCES platform.master_lists(code),
  code text NOT NULL CHECK (code ~ '^[A-Z][A-Z0-9_]{1,39}$'),
  labels jsonb NOT NULL CHECK (jsonb_typeof(labels) = 'object' AND length(trim(labels ->> 'en')) > 0 AND labels ? 'en'),
  sort_order int NOT NULL DEFAULT 100 CHECK (sort_order >= 0),
  is_active boolean NOT NULL DEFAULT true,
  metadata jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(metadata) = 'object'),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, list_code, code)
);
SELECT gym.enable_tenant_rls('master_values');
SELECT platform.add_touch_trigger('gym', 'master_values');

CREATE FUNCTION platform.enforce_master_code() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Deactivate a master value instead of deleting it' USING ERRCODE = '23514';
  END IF;
  IF TG_OP = 'UPDATE' AND (OLD.list_code, OLD.code) IS DISTINCT FROM (NEW.list_code, NEW.code) THEN
    RAISE EXCEPTION 'Master list codes are immutable' USING ERRCODE = '23514';
  END IF;
  IF EXISTS (SELECT 1 FROM platform.master_lists WHERE code = NEW.list_code AND engine_backed)
    AND NOT EXISTS (SELECT 1 FROM platform.master_engine_codes WHERE list_code = NEW.list_code AND code = NEW.code)
  THEN RAISE EXCEPTION 'Engine-backed code must be defined in a migration' USING ERRCODE = '23514'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER guard_master_templates BEFORE INSERT OR UPDATE OR DELETE ON platform.master_templates
FOR EACH ROW EXECUTE FUNCTION platform.enforce_master_code();
CREATE TRIGGER guard_master_values BEFORE INSERT OR UPDATE OR DELETE ON gym.master_values
FOR EACH ROW EXECUTE FUNCTION platform.enforce_master_code();

INSERT INTO platform.master_lists (code, name_en, name_hi, engine_backed) VALUES
  ('MEMBER_SOURCE', 'Member source', 'सदस्य स्रोत', true),
  ('MEMBER_TAG', 'Member tags', 'सदस्य टैग', false);
INSERT INTO platform.master_engine_codes (list_code, code)
SELECT 'MEMBER_SOURCE', code FROM unnest(ARRAY['WALK_IN', 'REFERRAL', 'LEAD', 'IMPORT', 'APP', 'OTHER']) AS codes(code);
INSERT INTO platform.master_templates (list_code, code, labels, sort_order)
VALUES
  ('MEMBER_SOURCE', 'WALK_IN', '{"en":"Walk-in","hi":"वॉक-इन"}', 10),
  ('MEMBER_SOURCE', 'REFERRAL', '{"en":"Referral","hi":"रेफ़रल"}', 20),
  ('MEMBER_SOURCE', 'LEAD', '{"en":"Lead","hi":"लीड"}', 30),
  ('MEMBER_SOURCE', 'IMPORT', '{"en":"Import","hi":"आयात"}', 40),
  ('MEMBER_SOURCE', 'APP', '{"en":"Member app","hi":"सदस्य ऐप"}', 50),
  ('MEMBER_SOURCE', 'OTHER', '{"en":"Other","hi":"अन्य"}', 60),
  ('MEMBER_TAG', 'VIP', '{"en":"VIP","hi":"वीआईपी"}', 10);

INSERT INTO gym.master_values (tenant_id, list_code, code, labels, sort_order, is_active, metadata)
SELECT tenants.id, templates.list_code, templates.code, templates.labels, templates.sort_order, templates.is_active, templates.metadata
FROM platform.tenants CROSS JOIN platform.master_templates AS templates;
