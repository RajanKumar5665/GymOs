CREATE TABLE gym.online_checkouts (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id uuid NOT NULL,
  invoice_id uuid NOT NULL,
  amount_paise bigint NOT NULL CHECK (amount_paise > 0),
  expires_at timestamptz NOT NULL,
  state text NOT NULL DEFAULT 'PENDING' CHECK (state IN ('PENDING','OPEN','PAID','REVIEW','CLOSED')),
  provider_link_id text,
  provider_payment_id text,
  checkout_url text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, provider_link_id),
  UNIQUE (tenant_id, provider_payment_id),
  FOREIGN KEY (tenant_id, invoice_id) REFERENCES gym.invoices (tenant_id, id)
);
CREATE INDEX online_checkout_invoice_idx ON gym.online_checkouts (tenant_id, invoice_id, expires_at DESC);
CREATE INDEX online_checkout_review_idx ON gym.online_checkouts (tenant_id, created_at DESC) WHERE state = 'REVIEW';
SELECT gym.enable_tenant_rls('online_checkouts');

UPDATE platform.module_catalog SET release_state = 'BETA'
WHERE key = 'online_payments' AND release_state = 'COMING_SOON';
