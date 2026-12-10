CREATE TABLE gym.invoice_whatsapp_preferences (
  tenant_id uuid NOT NULL,
  member_id uuid NOT NULL,
  phone text NOT NULL,
  enabled boolean NOT NULL,
  source text NOT NULL CHECK (source IN ('DESK','APP')),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, member_id),
  FOREIGN KEY (tenant_id, member_id) REFERENCES gym.members (tenant_id, id)
);
SELECT gym.enable_tenant_rls('invoice_whatsapp_preferences');

CREATE TABLE gym.invoice_whatsapp_deliveries (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id uuid NOT NULL,
  invoice_id uuid NOT NULL,
  recipient text,
  provider_message_id text,
  state text NOT NULL DEFAULT 'QUEUED' CHECK (state IN
    ('QUEUED','SENDING','RETRY','ACCEPTED','SENT','DELIVERED','READ','SKIPPED','FAILED','UNKNOWN')),
  reason text,
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, invoice_id),
  UNIQUE (tenant_id, provider_message_id),
  FOREIGN KEY (tenant_id, invoice_id) REFERENCES gym.invoices (tenant_id, id)
);
SELECT gym.enable_tenant_rls('invoice_whatsapp_deliveries');
