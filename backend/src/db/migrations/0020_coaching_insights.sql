CREATE TABLE gym.exercise_library (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id uuid NOT NULL,
  name text NOT NULL,
  muscle_group text NOT NULL,
  instructions text NOT NULL,
  UNIQUE (tenant_id, id)
);
CREATE UNIQUE INDEX exercise_library_name_idx ON gym.exercise_library (tenant_id, lower(name));
SELECT gym.enable_tenant_rls('exercise_library');

CREATE TABLE gym.coaching_plans (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id uuid NOT NULL,
  member_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('WORKOUT','DIET','TRAINING')),
  name text NOT NULL,
  starts_on date NOT NULL,
  ends_on date NOT NULL CHECK (ends_on >= starts_on),
  payload jsonb NOT NULL CHECK (jsonb_typeof(payload) = 'object'),
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  archived_at timestamptz,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, member_id) REFERENCES gym.members (tenant_id, id),
  FOREIGN KEY (tenant_id, created_by) REFERENCES gym.users (tenant_id, id)
);
CREATE INDEX coaching_plans_lookup_idx ON gym.coaching_plans (tenant_id, member_id, kind, starts_on DESC, id);
SELECT gym.enable_tenant_rls('coaching_plans');

CREATE TABLE gym.training_sessions (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id uuid NOT NULL,
  plan_id uuid NOT NULL,
  session_on date NOT NULL,
  notes text NOT NULL DEFAULT '',
  recorded_by uuid NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, plan_id, session_on),
  FOREIGN KEY (tenant_id, plan_id) REFERENCES gym.coaching_plans (tenant_id, id),
  FOREIGN KEY (tenant_id, recorded_by) REFERENCES gym.users (tenant_id, id)
);
SELECT gym.enable_tenant_rls('training_sessions');

INSERT INTO gym.role_permissions (tenant_id, role_id, permission)
SELECT tenant_id, id, 'coaching.manage' FROM gym.roles
WHERE is_system AND key IN ('OWNER', 'MANAGER', 'TRAINER')
ON CONFLICT DO NOTHING;

UPDATE platform.module_catalog SET release_state = 'BETA' WHERE key IN
  ('workouts','diet','training','retention','engagement','advanced_reports') AND release_state = 'COMING_SOON';

INSERT INTO platform.module_dependencies (module_key, requires_key) VALUES
  ('workouts','members'), ('diet','members'), ('training','members'),
  ('retention','memberships'), ('retention','attendance'),
  ('engagement','attendance'), ('advanced_reports','billing')
ON CONFLICT DO NOTHING;
