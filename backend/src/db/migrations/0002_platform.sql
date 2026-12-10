-- 0002 – control plane: identities, sessions, vendor admins, tenants, plans, entitlements,
-- invitations, credentials, jobs, webhooks, audit.

CREATE TABLE platform.identities (
  id                uuid PRIMARY KEY DEFAULT uuidv7(),
  phone             text UNIQUE CHECK (phone ~ '^\+[1-9]\d{7,14}$'),
  email             citext UNIQUE,
  password_hash     text,
  full_name         text NOT NULL,
  phone_verified_at timestamptz,
  email_verified_at timestamptz,
  failed_logins     int NOT NULL DEFAULT 0,
  locked_until      timestamptz,
  status            text NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','LOCKED','DELETED')),
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  CHECK (phone IS NOT NULL OR email IS NOT NULL)
);
SELECT platform.add_touch_trigger('platform', 'identities');

CREATE TABLE platform.vendor_admins (
  id             uuid PRIMARY KEY DEFAULT uuidv7(),
  email          citext NOT NULL UNIQUE,
  password_hash  text NOT NULL,
  full_name      text NOT NULL,
  role           text NOT NULL CHECK (role IN ('SUPER_ADMIN','SUPPORT','FINANCE')),
  mfa_secret_enc text,                         -- AES-GCM encrypted TOTP secret; NULL = MFA not set up
  failed_logins  int NOT NULL DEFAULT 0,
  locked_until   timestamptz,
  status         text NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','DISABLED')),
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now()
);
SELECT platform.add_touch_trigger('platform', 'vendor_admins');

-- Refresh-token sessions for both identities and vendor admins.
CREATE TABLE platform.sessions (
  id                 uuid PRIMARY KEY DEFAULT uuidv7(),
  subject_type       text NOT NULL CHECK (subject_type IN ('IDENTITY','VENDOR')),
  subject_id         uuid NOT NULL,
  family_id          uuid NOT NULL,              -- rotation family; reuse of an old token revokes the family
  refresh_token_hash text NOT NULL UNIQUE,
  tenant_id          uuid,                       -- selected tenant (identities only)
  user_agent         text,
  ip                 inet,
  expires_at         timestamptz NOT NULL,
  rotated_at         timestamptz,
  revoked_at         timestamptz,
  created_at         timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX sessions_subject_idx ON platform.sessions (subject_type, subject_id) WHERE revoked_at IS NULL;
CREATE INDEX sessions_family_idx ON platform.sessions (family_id);

CREATE TABLE platform.otp_codes (
  id          uuid PRIMARY KEY DEFAULT uuidv7(),
  phone       text NOT NULL,
  code_hash   text NOT NULL,
  attempts    int NOT NULL DEFAULT 0,
  expires_at  timestamptz NOT NULL,
  consumed_at timestamptz,
  ip          inet,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX otp_codes_phone_idx ON platform.otp_codes (phone, created_at DESC);

CREATE TABLE platform.tenants (
  id                uuid PRIMARY KEY DEFAULT uuidv7(),
  slug              citext NOT NULL UNIQUE,
  gym_code          text NOT NULL UNIQUE CHECK (gym_code ~ '^[A-Z0-9]{6}$'),
  name              text NOT NULL,
  legal_name        text,
  gstin             text,
  city              text,
  state_code        char(2),
  timezone          text NOT NULL DEFAULT 'Asia/Kolkata',
  currency          char(3) NOT NULL DEFAULT 'INR',
  status            text NOT NULL CHECK (status IN
                     ('PROVISIONING','PROVISIONING_FAILED','TRIAL','ACTIVE','PAST_DUE','SUSPENDED','ARCHIVED')),
  status_reason     text,
  owner_identity_id uuid REFERENCES platform.identities(id),
  owner_name        text NOT NULL,
  owner_email       citext NOT NULL,
  owner_phone       text,
  created_by        uuid REFERENCES platform.vendor_admins(id),
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now()
);
SELECT platform.add_touch_trigger('platform', 'tenants');
CREATE INDEX tenants_status_idx ON platform.tenants (status, created_at DESC);

CREATE TABLE platform.tenant_domains (
  id          uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id   uuid NOT NULL REFERENCES platform.tenants(id),
  hostname    citext NOT NULL UNIQUE,
  kind        text NOT NULL CHECK (kind IN ('SUBDOMAIN','CUSTOM')),
  verified_at timestamptz,
  is_primary  boolean NOT NULL DEFAULT false,
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE platform.tenant_database_configs (
  tenant_id  uuid PRIMARY KEY REFERENCES platform.tenants(id),
  mode       text NOT NULL DEFAULT 'SHARED' CHECK (mode IN ('SHARED','DEDICATED')),
  secret_ref text,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE platform.module_catalog (
  key           text PRIMARY KEY,
  name          text NOT NULL,
  description   text,
  release_state text NOT NULL CHECK (release_state IN ('GA','BETA','COMING_SOON','DEPRECATED')),
  sort_order    int NOT NULL DEFAULT 100
);

CREATE TABLE platform.subscription_plans (
  id          uuid PRIMARY KEY DEFAULT uuidv7(),
  code        text NOT NULL UNIQUE,
  name        text NOT NULL,
  price_paise bigint NOT NULL CHECK (price_paise >= 0),
  interval    text NOT NULL CHECK (interval IN ('MONTH','QUARTER','YEAR')),
  is_public   boolean NOT NULL DEFAULT true,
  sort_order  int NOT NULL DEFAULT 100,
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE platform.plan_modules (
  plan_id    uuid NOT NULL REFERENCES platform.subscription_plans(id) ON DELETE CASCADE,
  module_key text NOT NULL REFERENCES platform.module_catalog(key),
  PRIMARY KEY (plan_id, module_key)
);

CREATE TABLE platform.plan_limits (
  plan_id   uuid NOT NULL REFERENCES platform.subscription_plans(id) ON DELETE CASCADE,
  limit_key text NOT NULL,
  value     int NOT NULL CHECK (value >= -1),     -- -1 = unlimited
  PRIMARY KEY (plan_id, limit_key)
);

CREATE TABLE platform.tenant_subscriptions (
  id                   uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id            uuid NOT NULL REFERENCES platform.tenants(id),
  plan_id              uuid NOT NULL REFERENCES platform.subscription_plans(id),
  status               text NOT NULL CHECK (status IN ('TRIAL','ACTIVE','PAST_DUE','CANCELLED','EXPIRED')),
  current_period_start date NOT NULL,
  current_period_end   date NOT NULL,
  trial_ends_at        date,
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now()
);
SELECT platform.add_touch_trigger('platform', 'tenant_subscriptions');
CREATE UNIQUE INDEX one_live_subscription ON platform.tenant_subscriptions (tenant_id)
  WHERE status IN ('TRIAL','ACTIVE','PAST_DUE');

CREATE TABLE platform.tenant_module_overrides (
  tenant_id  uuid NOT NULL REFERENCES platform.tenants(id),
  module_key text NOT NULL REFERENCES platform.module_catalog(key),
  state      text NOT NULL CHECK (state IN ('ENABLED','DISABLED')),
  reason     text,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, module_key)
);

CREATE TABLE platform.tenant_limit_overrides (
  tenant_id uuid NOT NULL REFERENCES platform.tenants(id),
  limit_key text NOT NULL,
  value     int NOT NULL CHECK (value >= -1),
  PRIMARY KEY (tenant_id, limit_key)
);

-- Owner AND staff invitations.
CREATE TABLE platform.invitations (
  id          uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id   uuid NOT NULL REFERENCES platform.tenants(id),
  email       citext NOT NULL,
  full_name   text NOT NULL,
  phone       text,
  role_key    text NOT NULL,
  branch_ids  uuid[] NOT NULL DEFAULT '{}',
  all_branches boolean NOT NULL DEFAULT false,
  token_hash  text NOT NULL UNIQUE,
  expires_at  timestamptz NOT NULL,
  consumed_at timestamptz,
  revoked_at  timestamptz,
  invited_by_type text NOT NULL CHECK (invited_by_type IN ('VENDOR','USER','SYSTEM')),
  invited_by  uuid,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX invitations_tenant_idx ON platform.invitations (tenant_id, created_at DESC);

CREATE TABLE platform.integration_credentials (
  id          uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id   uuid REFERENCES platform.tenants(id),
  provider    text NOT NULL,
  webhook_key text UNIQUE,
  secret_enc  text NOT NULL,
  status      text NOT NULL DEFAULT 'ACTIVE',
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, provider)
);

CREATE TABLE platform.provisioning_jobs (
  id         uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id  uuid NOT NULL REFERENCES platform.tenants(id),
  step       text NOT NULL,
  status     text NOT NULL CHECK (status IN ('QUEUED','RUNNING','SUCCEEDED','FAILED')),
  attempts   int NOT NULL DEFAULT 0,
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, step)
);
SELECT platform.add_touch_trigger('platform', 'provisioning_jobs');

-- Postgres-backed job queue (transactional outbox). See docs/adr/0003.
CREATE TABLE platform.jobs (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name         text NOT NULL,
  payload      jsonb NOT NULL DEFAULT '{}',
  tenant_id    uuid,
  dedupe_key   text UNIQUE,
  status       text NOT NULL DEFAULT 'QUEUED' CHECK (status IN ('QUEUED','RUNNING','SUCCEEDED','FAILED','DEAD')),
  run_at       timestamptz NOT NULL DEFAULT now(),
  attempts     int NOT NULL DEFAULT 0,
  max_attempts int NOT NULL DEFAULT 5,
  last_error   text,
  locked_at    timestamptz,
  finished_at  timestamptz,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX jobs_ready_idx ON platform.jobs (run_at) WHERE status = 'QUEUED';

CREATE TABLE platform.webhook_events (
  provider     text NOT NULL,
  event_id     text NOT NULL,
  tenant_id    uuid,
  payload      jsonb NOT NULL,
  received_at  timestamptz NOT NULL DEFAULT now(),
  processed_at timestamptz,
  PRIMARY KEY (provider, event_id)
);

CREATE TABLE platform.audit_logs (
  id              bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  tenant_id       uuid,
  actor_type      text NOT NULL CHECK (actor_type IN ('VENDOR','USER','SYSTEM')),
  actor_id        uuid,
  impersonator_id uuid,
  action          text NOT NULL,
  entity_type     text,
  entity_id       uuid,
  before          jsonb,
  after           jsonb,
  ip              inet,
  request_id      text,
  created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX audit_logs_tenant_idx ON platform.audit_logs (tenant_id, created_at DESC);
CREATE INDEX audit_logs_created_idx ON platform.audit_logs (created_at DESC);
-- Append-only for the app.
REVOKE UPDATE, DELETE ON platform.audit_logs FROM gymos_app;
