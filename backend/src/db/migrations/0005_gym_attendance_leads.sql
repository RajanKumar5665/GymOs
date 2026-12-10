-- 0005 – kiosks, attendance, leads, measurements, consents, automations, message log.

CREATE TABLE gym.kiosk_devices (
  id                 uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id          uuid NOT NULL,
  branch_id          uuid NOT NULL,
  name               text NOT NULL,
  pairing_code       text UNIQUE,              -- shown once in gym web, consumed on pairing
  pairing_expires_at timestamptz,
  token_hash         text UNIQUE,
  last_seen_at       timestamptz,
  revoked_at         timestamptz,
  created_at         timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, branch_id) REFERENCES gym.branches (tenant_id, id)
);
SELECT gym.enable_tenant_rls('kiosk_devices');

-- Kiosk pairing/auth happens before we know the tenant, so the lookup goes through a
-- SECURITY DEFINER function that returns only the tenant + kiosk ids for a token/code hash.
CREATE OR REPLACE FUNCTION platform.find_kiosk_by_token(p_token_hash text)
RETURNS TABLE (kiosk_id uuid, tenant_id uuid, branch_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, gym AS $$
  SELECT k.id, k.tenant_id, k.branch_id FROM gym.kiosk_devices k
  WHERE k.token_hash = p_token_hash AND k.revoked_at IS NULL
$$;
CREATE OR REPLACE FUNCTION platform.find_kiosk_by_pairing_code(p_code text)
RETURNS TABLE (kiosk_id uuid, tenant_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, gym AS $$
  SELECT k.id, k.tenant_id FROM gym.kiosk_devices k
  WHERE k.pairing_code = p_code AND k.pairing_expires_at > now() AND k.revoked_at IS NULL
$$;
REVOKE ALL ON FUNCTION platform.find_kiosk_by_token(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION platform.find_kiosk_by_pairing_code(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION platform.find_kiosk_by_token(text) TO gymos_app;
GRANT EXECUTE ON FUNCTION platform.find_kiosk_by_pairing_code(text) TO gymos_app;

CREATE TABLE gym.attendance (
  id             uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id      uuid NOT NULL,
  branch_id      uuid NOT NULL,
  member_id      uuid NOT NULL,
  checked_in_at  timestamptz NOT NULL DEFAULT now(),
  checked_out_at timestamptz,
  method         text NOT NULL CHECK (method IN ('KIOSK_QR','MEMBER_QR','MANUAL','BIOMETRIC')),
  outcome        text NOT NULL CHECK (outcome IN ('ALLOWED','ALLOWED_WITH_WARNING','DENIED_NO_MEMBERSHIP',
                   'DENIED_EXPIRED','DENIED_FROZEN','DENIED_UPCOMING','DENIED_SUSPENDED')),
  membership_id  uuid,
  kiosk_id       uuid,
  recorded_by    uuid,
  FOREIGN KEY (tenant_id, branch_id) REFERENCES gym.branches (tenant_id, id),
  FOREIGN KEY (tenant_id, member_id) REFERENCES gym.members (tenant_id, id)
);
SELECT gym.enable_tenant_rls('attendance');
CREATE INDEX attendance_member_idx ON gym.attendance (tenant_id, member_id, checked_in_at DESC);
CREATE INDEX attendance_branch_idx ON gym.attendance (tenant_id, branch_id, checked_in_at DESC);
CREATE INDEX attendance_time_idx ON gym.attendance (tenant_id, checked_in_at DESC, id DESC);

CREATE TABLE gym.leads (
  id                  uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id           uuid NOT NULL,
  branch_id           uuid NOT NULL,
  full_name           text NOT NULL,
  phone               text NOT NULL,
  email               citext,
  source              text NOT NULL,
  interest            text,
  status              text NOT NULL DEFAULT 'NEW' CHECK (status IN ('NEW','CONTACTED','TRIAL','WON','LOST')),
  lost_reason         text,
  assigned_to         uuid,
  next_follow_up_at   timestamptz,
  converted_member_id uuid,
  created_by          uuid,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now(),
  CHECK (status <> 'LOST' OR lost_reason IS NOT NULL),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, branch_id) REFERENCES gym.branches (tenant_id, id),
  FOREIGN KEY (tenant_id, assigned_to) REFERENCES gym.users (tenant_id, id),
  FOREIGN KEY (tenant_id, converted_member_id) REFERENCES gym.members (tenant_id, id)
);
SELECT platform.add_touch_trigger('gym', 'leads');
SELECT gym.enable_tenant_rls('leads');
CREATE INDEX leads_list_idx ON gym.leads (tenant_id, created_at DESC, id DESC);
CREATE INDEX leads_followup_idx ON gym.leads (tenant_id, next_follow_up_at) WHERE status IN ('NEW','CONTACTED','TRIAL');

CREATE TABLE gym.lead_activities (
  id         uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id  uuid NOT NULL,
  lead_id    uuid NOT NULL,
  type       text NOT NULL CHECK (type IN ('NOTE','CALL','WHATSAPP','VISIT','STATUS_CHANGE','CONVERTED')),
  body       text,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, lead_id) REFERENCES gym.leads (tenant_id, id) ON DELETE CASCADE
);
SELECT gym.enable_tenant_rls('lead_activities');
CREATE INDEX lead_activities_idx ON gym.lead_activities (tenant_id, lead_id, created_at DESC);

CREATE TABLE gym.body_measurements (
  id           uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id    uuid NOT NULL,
  member_id    uuid NOT NULL,
  measured_on  date NOT NULL,
  weight_g     int CHECK (weight_g > 0),
  height_mm    int CHECK (height_mm > 0),
  body_fat_bp  int CHECK (body_fat_bp BETWEEN 0 AND 10000),
  measurements jsonb NOT NULL DEFAULT '{}',
  recorded_by  uuid,
  created_at   timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, member_id) REFERENCES gym.members (tenant_id, id)
);
SELECT gym.enable_tenant_rls('body_measurements');
CREATE INDEX body_measurements_idx ON gym.body_measurements (tenant_id, member_id, measured_on DESC);

CREATE TABLE gym.consents (
  id          uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id   uuid NOT NULL,
  member_id   uuid NOT NULL,
  kind        text NOT NULL CHECK (kind IN ('WAIVER','PRIVACY','MARKETING_WHATSAPP','MARKETING_SMS','HEALTH_DATA')),
  version     text NOT NULL,
  granted     boolean NOT NULL,
  source      text NOT NULL CHECK (source IN ('APP','DESK','IMPORT')),
  recorded_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, member_id) REFERENCES gym.members (tenant_id, id)
);
SELECT gym.enable_tenant_rls('consents');

CREATE TABLE gym.automation_rules (
  id           uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id    uuid NOT NULL,
  trigger      text NOT NULL CHECK (trigger IN ('MEMBERSHIP_EXPIRING','DUE_PENDING','BIRTHDAY','ABSENT_DAYS','WELCOME')),
  params       jsonb NOT NULL DEFAULT '{}',
  channel      text NOT NULL CHECK (channel IN ('WHATSAPP','SMS','EMAIL','PUSH')),
  template_key text NOT NULL,
  is_enabled   boolean NOT NULL DEFAULT true,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, trigger, template_key)
);
SELECT gym.enable_tenant_rls('automation_rules');

CREATE TABLE gym.message_log (
  id              uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id       uuid NOT NULL,
  member_id       uuid,
  channel         text NOT NULL,
  template_key    text NOT NULL,
  recipient       text NOT NULL,
  dedupe_key      text NOT NULL,
  status          text NOT NULL CHECK (status IN ('QUEUED','SENT','DELIVERED','READ','FAILED')),
  provider_msg_id text,
  error           text,
  created_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, dedupe_key)
);
SELECT gym.enable_tenant_rls('message_log');
CREATE INDEX message_log_idx ON gym.message_log (tenant_id, created_at DESC);
