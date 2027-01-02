-- What a trainer earns for each completed personal training session.
CREATE TABLE gym.trainer_rates (
  tenant_id uuid NOT NULL,
  trainer_id uuid NOT NULL,
  session_paise bigint NOT NULL CHECK (session_paise BETWEEN 0 AND 10000000),
  PRIMARY KEY (tenant_id, trainer_id),
  FOREIGN KEY (tenant_id, trainer_id) REFERENCES gym.users (tenant_id, id)
);
SELECT gym.enable_tenant_rls('trainer_rates');

CREATE TABLE gym.training_bookings (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id uuid NOT NULL,
  plan_id uuid NOT NULL,
  member_id uuid NOT NULL,
  trainer_id uuid NOT NULL,
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL CHECK (ends_at > starts_at),
  status text NOT NULL DEFAULT 'BOOKED' CHECK (status IN ('BOOKED', 'COMPLETED', 'CANCELLED', 'NO_SHOW')),
  -- Copied from the trainer's rate on completion, so later rate changes never rewrite earnings.
  commission_paise bigint NOT NULL DEFAULT 0 CHECK (commission_paise >= 0),
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, plan_id) REFERENCES gym.coaching_plans (tenant_id, id),
  FOREIGN KEY (tenant_id, member_id) REFERENCES gym.members (tenant_id, id),
  FOREIGN KEY (tenant_id, trainer_id) REFERENCES gym.users (tenant_id, id),
  FOREIGN KEY (tenant_id, created_by) REFERENCES gym.users (tenant_id, id)
);
SELECT gym.enable_tenant_rls('training_bookings');
CREATE INDEX training_bookings_trainer_idx ON gym.training_bookings (tenant_id, trainer_id, starts_at);
CREATE INDEX training_bookings_member_idx ON gym.training_bookings (tenant_id, member_id, starts_at);
CREATE INDEX training_bookings_plan_idx ON gym.training_bookings (tenant_id, plan_id);

-- Progress is counted from attendance, one visit per day, so nothing can drift.
CREATE TABLE gym.challenges (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id uuid NOT NULL,
  name text NOT NULL,
  starts_on date NOT NULL,
  ends_on date NOT NULL CHECK (ends_on >= starts_on),
  target_visits int NOT NULL CHECK (target_visits BETWEEN 1 AND 366),
  created_at timestamptz NOT NULL DEFAULT now(),
  archived_at timestamptz,
  UNIQUE (tenant_id, id)
);
SELECT gym.enable_tenant_rls('challenges');
