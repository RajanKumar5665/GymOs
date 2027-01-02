-- Who came to a booked class. NULL means not marked yet.
ALTER TABLE gym.class_bookings
  ADD COLUMN attendance text CHECK (attendance IN ('ATTENDED', 'NO_SHOW')),
  ADD CONSTRAINT class_bookings_attendance_booked CHECK (attendance IS NULL OR status = 'BOOKED');

-- Extra membership days a member earns per paid referral. 0 keeps rewards off.
ALTER TABLE gym.settings
  ADD COLUMN referral_bonus_days int NOT NULL DEFAULT 0 CHECK (referral_bonus_days BETWEEN 0 AND 90);

-- One reward per referred member, ever.
CREATE TABLE gym.referral_rewards (
  tenant_id uuid NOT NULL,
  referred_member_id uuid NOT NULL,
  referrer_member_id uuid NOT NULL,
  membership_id uuid NOT NULL,
  bonus_days int NOT NULL CHECK (bonus_days BETWEEN 1 AND 90),
  awarded_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, referred_member_id),
  CHECK (referred_member_id <> referrer_member_id),
  FOREIGN KEY (tenant_id, referred_member_id) REFERENCES gym.members (tenant_id, id),
  FOREIGN KEY (tenant_id, referrer_member_id) REFERENCES gym.members (tenant_id, id),
  FOREIGN KEY (tenant_id, membership_id) REFERENCES gym.memberships (tenant_id, id)
);
SELECT gym.enable_tenant_rls('referral_rewards');
CREATE INDEX members_referred_idx ON gym.members (tenant_id, created_at DESC, id) WHERE referred_by_member_id IS NOT NULL;
