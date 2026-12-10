-- 0003 – tenant core: branches, roles, users, members, settings.
-- Every table: tenant_id, composite FKs (tenant_id, x_id), RLS forced.

CREATE TABLE gym.settings (
  tenant_id            uuid PRIMARY KEY,
  member_auto_approve  boolean NOT NULL DEFAULT true,
  checkin_cooldown_min int NOT NULL DEFAULT 180 CHECK (checkin_cooldown_min BETWEEN 0 AND 1440),
  block_checkin_on_dues boolean NOT NULL DEFAULT false,
  renewal_start_policy text NOT NULL DEFAULT 'CONTINUE' CHECK (renewal_start_policy IN ('CONTINUE','TODAY')),
  default_due_days     int NOT NULL DEFAULT 7 CHECK (default_due_days BETWEEN 0 AND 90),
  max_discount_bp_without_approval int NOT NULL DEFAULT 2000,
  brand_color          text NOT NULL DEFAULT '#16a34a',
  logo_key             text,
  member_code_prefix   text NOT NULL DEFAULT 'M',
  next_member_number   int NOT NULL DEFAULT 1,
  updated_at           timestamptz NOT NULL DEFAULT now()
);
SELECT platform.add_touch_trigger('gym', 'settings');
SELECT gym.enable_tenant_rls('settings');

CREATE TABLE gym.branches (
  id            uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id     uuid NOT NULL,
  name          text NOT NULL,
  code          text NOT NULL CHECK (code ~ '^[A-Z0-9]{1,3}$'),
  address       jsonb NOT NULL DEFAULT '{}',
  state_code    char(2),
  gstin         text,
  latitude      numeric(9,6),
  longitude     numeric(9,6),
  qr_secret_enc text NOT NULL,
  is_active     boolean NOT NULL DEFAULT true,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, code),
  UNIQUE (tenant_id, id)
);
SELECT platform.add_touch_trigger('gym', 'branches');
SELECT gym.enable_tenant_rls('branches');

CREATE TABLE gym.roles (
  id        uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id uuid NOT NULL,
  key       text NOT NULL,
  name      text NOT NULL,
  is_system boolean NOT NULL DEFAULT false,
  UNIQUE (tenant_id, key),
  UNIQUE (tenant_id, id)
);
SELECT gym.enable_tenant_rls('roles');

CREATE TABLE gym.role_permissions (
  tenant_id  uuid NOT NULL,
  role_id    uuid NOT NULL,
  permission text NOT NULL,
  PRIMARY KEY (tenant_id, role_id, permission),
  FOREIGN KEY (tenant_id, role_id) REFERENCES gym.roles (tenant_id, id) ON DELETE CASCADE
);
SELECT gym.enable_tenant_rls('role_permissions');

CREATE TABLE gym.users (
  id           uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id    uuid NOT NULL,
  identity_id  uuid NOT NULL,          -- platform.identities.id (no cross-schema FK: dedicated DBs, ADR 0002)
  kind         text NOT NULL CHECK (kind IN ('STAFF','MEMBER')),
  role_id      uuid,
  status       text NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('INVITED','ACTIVE','DISABLED')),
  all_branches boolean NOT NULL DEFAULT false,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, identity_id, kind),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, role_id) REFERENCES gym.roles (tenant_id, id),
  CHECK (kind = 'MEMBER' OR role_id IS NOT NULL)
);
SELECT platform.add_touch_trigger('gym', 'users');
SELECT gym.enable_tenant_rls('users');
CREATE INDEX users_identity_idx ON gym.users (identity_id);

CREATE TABLE gym.user_branches (
  tenant_id uuid NOT NULL,
  user_id   uuid NOT NULL,
  branch_id uuid NOT NULL,
  PRIMARY KEY (tenant_id, user_id, branch_id),
  FOREIGN KEY (tenant_id, user_id)   REFERENCES gym.users (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, branch_id) REFERENCES gym.branches (tenant_id, id)
);
SELECT gym.enable_tenant_rls('user_branches');

CREATE TABLE gym.members (
  id                    uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id             uuid NOT NULL,
  user_id               uuid,
  home_branch_id        uuid NOT NULL,
  member_code           text NOT NULL,
  full_name             text NOT NULL,
  phone                 text NOT NULL,
  email                 citext,
  gender                text CHECK (gender IN ('MALE','FEMALE','OTHER','UNDISCLOSED')),
  date_of_birth         date,
  address               jsonb NOT NULL DEFAULT '{}',
  emergency_contact     jsonb,
  photo_key             text,
  tags                  text[] NOT NULL DEFAULT '{}',
  notes                 text,
  source                text,
  referred_by_member_id uuid,
  status                text NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('PENDING_APPROVAL','ACTIVE','ARCHIVED')),
  import_batch_id       uuid,
  created_by            uuid,
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, member_code),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, home_branch_id) REFERENCES gym.branches (tenant_id, id),
  FOREIGN KEY (tenant_id, user_id)        REFERENCES gym.users (tenant_id, id),
  FOREIGN KEY (tenant_id, referred_by_member_id) REFERENCES gym.members (tenant_id, id)
);
SELECT platform.add_touch_trigger('gym', 'members');
SELECT gym.enable_tenant_rls('members');
-- One non-archived member per phone per tenant (prevents duplicates after imports).
CREATE UNIQUE INDEX members_phone_uq ON gym.members (tenant_id, phone) WHERE status <> 'ARCHIVED';
CREATE UNIQUE INDEX members_user_uq ON gym.members (tenant_id, user_id) WHERE user_id IS NOT NULL;
CREATE INDEX members_list_idx ON gym.members (tenant_id, status, created_at DESC, id DESC);
CREATE INDEX members_name_trgm ON gym.members USING gin (full_name gin_trgm_ops);

-- Vendor dashboards need member counts across tenants. SECURITY DEFINER runs as gymos_owner
-- (BYPASSRLS) and returns only aggregates, never rows.
CREATE OR REPLACE FUNCTION platform.tenant_member_counts()
RETURNS TABLE (tenant_id uuid, member_count bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, gym AS $$
  SELECT m.tenant_id, count(*) FROM gym.members m WHERE m.status = 'ACTIVE' GROUP BY m.tenant_id
$$;
REVOKE ALL ON FUNCTION platform.tenant_member_counts() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION platform.tenant_member_counts() TO gymos_app;
