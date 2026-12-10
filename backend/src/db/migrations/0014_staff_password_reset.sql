CREATE TABLE platform.staff_password_resets (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id uuid NOT NULL REFERENCES platform.tenants(id),
  identity_id uuid NOT NULL REFERENCES platform.identities(id),
  token_hash text NOT NULL UNIQUE,
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX staff_password_resets_identity_idx ON platform.staff_password_resets (tenant_id, identity_id)
WHERE consumed_at IS NULL;
