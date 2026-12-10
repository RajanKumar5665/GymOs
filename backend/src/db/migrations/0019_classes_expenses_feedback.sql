CREATE TABLE gym.class_sessions (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id uuid NOT NULL,
  branch_id uuid NOT NULL,
  name text NOT NULL,
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL CHECK (ends_at > starts_at),
  capacity integer NOT NULL CHECK (capacity BETWEEN 1 AND 250),
  cancelled_at timestamptz,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, branch_id) REFERENCES gym.branches (tenant_id, id)
);
CREATE INDEX class_sessions_schedule_idx ON gym.class_sessions (tenant_id, starts_at, id);
SELECT gym.enable_tenant_rls('class_sessions');

CREATE TABLE gym.class_bookings (
  tenant_id uuid NOT NULL,
  class_id uuid NOT NULL,
  member_id uuid NOT NULL,
  status text NOT NULL CHECK (status IN ('BOOKED','WAITLISTED')),
  joined_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (tenant_id, class_id, member_id),
  FOREIGN KEY (tenant_id, class_id) REFERENCES gym.class_sessions (tenant_id, id),
  FOREIGN KEY (tenant_id, member_id) REFERENCES gym.members (tenant_id, id)
);
CREATE INDEX class_bookings_waitlist_idx ON gym.class_bookings (tenant_id, class_id, status, joined_at, member_id);
SELECT gym.enable_tenant_rls('class_bookings');

CREATE TABLE gym.expenses (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id uuid NOT NULL,
  branch_id uuid NOT NULL,
  occurred_on date NOT NULL,
  category text NOT NULL CHECK (category IN ('RENT','UTILITIES','PAYROLL','EQUIPMENT','SUPPLIES','MARKETING','OTHER')),
  description text NOT NULL,
  amount_paise bigint NOT NULL CHECK (amount_paise BETWEEN 1 AND 100000000000),
  created_at timestamptz NOT NULL DEFAULT now(),
  voided_at timestamptz,
  void_reason text,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, branch_id) REFERENCES gym.branches (tenant_id, id)
);
CREATE INDEX expenses_period_idx ON gym.expenses (tenant_id, occurred_on DESC, id DESC);
SELECT gym.enable_tenant_rls('expenses');

CREATE TABLE gym.member_feedback (
  tenant_id uuid NOT NULL,
  member_id uuid NOT NULL,
  score smallint NOT NULL CHECK (score BETWEEN 0 AND 10),
  comment text NOT NULL DEFAULT '',
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, member_id),
  FOREIGN KEY (tenant_id, member_id) REFERENCES gym.members (tenant_id, id)
);
CREATE INDEX member_feedback_recent_idx ON gym.member_feedback (tenant_id, updated_at DESC, member_id);
SELECT gym.enable_tenant_rls('member_feedback');

INSERT INTO gym.role_permissions (tenant_id, role_id, permission)
SELECT r.tenant_id, r.id, p.permission
FROM gym.roles r
CROSS JOIN (VALUES ('classes.manage'), ('expenses.manage'), ('feedback.read')) AS p(permission)
WHERE r.is_system AND (r.key IN ('OWNER', 'MANAGER')
  OR (r.key = 'TRAINER' AND p.permission = 'classes.manage')
  OR (r.key = 'ACCOUNTANT' AND p.permission = 'expenses.manage'))
ON CONFLICT DO NOTHING;

UPDATE platform.module_catalog SET release_state = 'BETA'
WHERE key IN ('classes', 'expenses', 'feedback') AND release_state = 'COMING_SOON';

INSERT INTO platform.module_dependencies (module_key, requires_key) VALUES
  ('classes', 'members'), ('classes', 'branches'), ('expenses', 'branches'), ('feedback', 'members')
ON CONFLICT DO NOTHING;
