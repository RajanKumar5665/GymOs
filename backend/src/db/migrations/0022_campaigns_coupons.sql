CREATE TABLE gym.campaign_preferences (
  tenant_id uuid NOT NULL,
  member_id uuid NOT NULL,
  opted_in boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, member_id),
  FOREIGN KEY (tenant_id, member_id) REFERENCES gym.members (tenant_id, id)
);
SELECT gym.enable_tenant_rls('campaign_preferences');

CREATE TABLE gym.campaigns (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id uuid NOT NULL,
  title text NOT NULL,
  body text NOT NULL,
  segment text NOT NULL CHECK (segment IN ('ACTIVE', 'EXPIRING')),
  created_by uuid NOT NULL,
  sent_at timestamptz,
  recipient_count integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, created_by) REFERENCES gym.users (tenant_id, id)
);
CREATE INDEX campaigns_recent_idx ON gym.campaigns (tenant_id, created_at DESC, id DESC);
SELECT gym.enable_tenant_rls('campaigns');

CREATE TABLE gym.campaign_recipients (
  tenant_id uuid NOT NULL,
  campaign_id uuid NOT NULL,
  member_id uuid NOT NULL,
  PRIMARY KEY (tenant_id, campaign_id, member_id),
  FOREIGN KEY (tenant_id, campaign_id) REFERENCES gym.campaigns (tenant_id, id),
  FOREIGN KEY (tenant_id, member_id) REFERENCES gym.members (tenant_id, id)
);
CREATE INDEX campaign_member_inbox_idx ON gym.campaign_recipients (tenant_id, member_id, campaign_id);
SELECT gym.enable_tenant_rls('campaign_recipients');

CREATE TABLE gym.membership_coupons (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id uuid NOT NULL,
  code text NOT NULL,
  rate_bp integer NOT NULL CHECK (rate_bp BETWEEN 1 AND 10000),
  ends_on date NOT NULL,
  max_redemptions integer NOT NULL CHECK (max_redemptions BETWEEN 1 AND 10000),
  active boolean NOT NULL DEFAULT true,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, code)
);
SELECT gym.enable_tenant_rls('membership_coupons');

CREATE TABLE gym.coupon_redemptions (
  tenant_id uuid NOT NULL,
  coupon_id uuid NOT NULL,
  member_id uuid NOT NULL,
  membership_id uuid NOT NULL,
  discount_paise bigint NOT NULL CHECK (discount_paise > 0),
  redeemed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, coupon_id, member_id),
  FOREIGN KEY (tenant_id, coupon_id) REFERENCES gym.membership_coupons (tenant_id, id),
  FOREIGN KEY (tenant_id, member_id) REFERENCES gym.members (tenant_id, id),
  FOREIGN KEY (tenant_id, membership_id) REFERENCES gym.memberships (tenant_id, id)
);
SELECT gym.enable_tenant_rls('coupon_redemptions');

INSERT INTO gym.role_permissions (tenant_id, role_id, permission)
SELECT tenant_id, id, p.permission FROM gym.roles
CROSS JOIN (VALUES ('campaigns.manage'), ('coupons.manage')) AS p(permission)
WHERE is_system AND key IN ('OWNER','MANAGER') ON CONFLICT DO NOTHING;

UPDATE platform.module_catalog SET release_state = 'BETA'
WHERE key IN ('campaigns','coupons') AND release_state = 'COMING_SOON';
INSERT INTO platform.module_dependencies (module_key, requires_key) VALUES
  ('campaigns','members'), ('campaigns','memberships'), ('coupons','memberships')
ON CONFLICT DO NOTHING;
