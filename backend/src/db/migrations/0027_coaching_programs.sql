ALTER TABLE gym.exercise_library ADD COLUMN video_url text;
ALTER TABLE gym.coaching_plans ADD COLUMN personal boolean NOT NULL DEFAULT false;

CREATE TABLE gym.coaching_templates (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('WORKOUT', 'DIET')),
  name text NOT NULL,
  payload jsonb NOT NULL CHECK (jsonb_typeof(payload) = 'object')
);
CREATE UNIQUE INDEX coaching_templates_name_idx ON gym.coaching_templates (tenant_id, kind, lower(name));
SELECT gym.enable_tenant_rls('coaching_templates');

CREATE TABLE gym.coaching_foods (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id uuid NOT NULL,
  name text NOT NULL,
  nutrition jsonb NOT NULL CHECK (jsonb_typeof(nutrition) = 'object')
);
CREATE UNIQUE INDEX coaching_foods_name_idx ON gym.coaching_foods (tenant_id, lower(name));
SELECT gym.enable_tenant_rls('coaching_foods');

CREATE TABLE gym.coaching_journal (
  tenant_id uuid NOT NULL,
  member_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('WORKOUT', 'DIET')),
  entry_on date NOT NULL,
  entry_key text NOT NULL,
  payload jsonb NOT NULL CHECK (jsonb_typeof(payload) = 'object'),
  PRIMARY KEY (tenant_id, member_id, kind, entry_on, entry_key),
  FOREIGN KEY (tenant_id, member_id) REFERENCES gym.members (tenant_id, id)
);
SELECT gym.enable_tenant_rls('coaching_journal');
