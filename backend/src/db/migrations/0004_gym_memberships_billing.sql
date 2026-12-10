-- 0004 – membership plans, memberships, freezes, GST invoices, payments.

CREATE TABLE gym.membership_plans (
  id                 uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id          uuid NOT NULL,
  name               text NOT NULL,
  duration_days      int NOT NULL CHECK (duration_days > 0),
  price_paise        bigint NOT NULL CHECK (price_paise >= 0),
  gst_rate_bp        int NOT NULL DEFAULT 1800 CHECK (gst_rate_bp IN (0, 500, 1200, 1800, 2800)),
  price_includes_gst boolean NOT NULL DEFAULT true,
  sac_code           text NOT NULL DEFAULT '999723',
  max_freeze_days    int NOT NULL DEFAULT 0 CHECK (max_freeze_days >= 0),
  max_freezes        int NOT NULL DEFAULT 0 CHECK (max_freezes >= 0),
  is_active          boolean NOT NULL DEFAULT true,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, name)
);
SELECT platform.add_touch_trigger('gym', 'membership_plans');
SELECT gym.enable_tenant_rls('membership_plans');

-- Gap-free invoice numbering per (tenant, branch prefix, financial year).
CREATE TABLE gym.invoice_sequences (
  tenant_id   uuid NOT NULL,
  prefix      text NOT NULL,
  fiscal_year text NOT NULL CHECK (fiscal_year ~ '^\d{2}-\d{2}$'),
  last_number int NOT NULL DEFAULT 0,
  PRIMARY KEY (tenant_id, prefix, fiscal_year)
);
SELECT gym.enable_tenant_rls('invoice_sequences');

CREATE TABLE gym.invoices (
  id              uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id       uuid NOT NULL,
  branch_id       uuid NOT NULL,
  member_id       uuid,
  invoice_number  text NOT NULL CHECK (length(invoice_number) <= 16),
  invoice_date    date NOT NULL,
  place_of_supply char(2),
  customer_name   text NOT NULL,
  customer_gstin  text,
  subtotal_paise  bigint NOT NULL CHECK (subtotal_paise >= 0),   -- before discount, excl. GST
  discount_paise  bigint NOT NULL DEFAULT 0 CHECK (discount_paise >= 0),
  cgst_paise      bigint NOT NULL DEFAULT 0,
  sgst_paise      bigint NOT NULL DEFAULT 0,
  igst_paise      bigint NOT NULL DEFAULT 0,
  total_paise     bigint NOT NULL CHECK (total_paise >= 0),
  paid_paise      bigint NOT NULL DEFAULT 0,
  due_date        date,
  status          text NOT NULL CHECK (status IN ('DRAFT','ISSUED','PARTIALLY_PAID','PAID','VOID')),
  void_reason     text,
  created_by      uuid,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  CHECK (paid_paise >= 0 AND paid_paise <= total_paise),
  UNIQUE (tenant_id, invoice_number),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, branch_id) REFERENCES gym.branches (tenant_id, id),
  FOREIGN KEY (tenant_id, member_id) REFERENCES gym.members (tenant_id, id)
);
SELECT platform.add_touch_trigger('gym', 'invoices');
SELECT gym.enable_tenant_rls('invoices');
CREATE INDEX invoices_member_idx ON gym.invoices (tenant_id, member_id, invoice_date DESC);
CREATE INDEX invoices_list_idx ON gym.invoices (tenant_id, created_at DESC, id DESC);
CREATE INDEX invoices_dues_idx ON gym.invoices (tenant_id, due_date) WHERE status IN ('ISSUED','PARTIALLY_PAID');

CREATE TABLE gym.invoice_lines (
  id               uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id        uuid NOT NULL,
  invoice_id       uuid NOT NULL,
  description      text NOT NULL,
  hsn_sac          text,
  quantity         int NOT NULL DEFAULT 1 CHECK (quantity > 0),
  unit_price_paise bigint NOT NULL,
  discount_paise   bigint NOT NULL DEFAULT 0,
  gst_rate_bp      int NOT NULL,
  taxable_paise    bigint NOT NULL,
  tax_paise        bigint NOT NULL,
  line_total_paise bigint NOT NULL,
  ref_type         text,
  ref_id           uuid,
  FOREIGN KEY (tenant_id, invoice_id) REFERENCES gym.invoices (tenant_id, id) ON DELETE CASCADE
);
SELECT gym.enable_tenant_rls('invoice_lines');
CREATE INDEX invoice_lines_invoice_idx ON gym.invoice_lines (tenant_id, invoice_id);

CREATE TABLE gym.payments (
  id                 uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id          uuid NOT NULL,
  invoice_id         uuid NOT NULL,
  amount_paise       bigint NOT NULL CHECK (amount_paise <> 0),   -- negative = refund
  method             text NOT NULL CHECK (method IN ('CASH','UPI','CARD','BANK_TRANSFER','ONLINE','OTHER')),
  reference          text,
  gateway            text,
  gateway_payment_id text,
  idempotency_key    text,
  notes              text,
  received_at        timestamptz NOT NULL DEFAULT now(),
  received_by        uuid,
  created_at         timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, invoice_id) REFERENCES gym.invoices (tenant_id, id)
);
SELECT gym.enable_tenant_rls('payments');
CREATE INDEX payments_invoice_idx ON gym.payments (tenant_id, invoice_id);
CREATE INDEX payments_received_idx ON gym.payments (tenant_id, received_at DESC);
CREATE UNIQUE INDEX payments_gateway_uq ON gym.payments (tenant_id, gateway, gateway_payment_id) WHERE gateway_payment_id IS NOT NULL;
CREATE UNIQUE INDEX payments_idempotency_uq ON gym.payments (tenant_id, idempotency_key) WHERE idempotency_key IS NOT NULL;

CREATE TABLE gym.memberships (
  id              uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id       uuid NOT NULL,
  member_id       uuid NOT NULL,
  plan_id         uuid NOT NULL,
  plan_snapshot   jsonb NOT NULL,
  start_date      date NOT NULL,
  end_date        date NOT NULL,
  status          text NOT NULL CHECK (status IN ('UPCOMING','ACTIVE','FROZEN','EXPIRED','CANCELLED')),
  invoice_id      uuid,
  renewed_from_id uuid,
  cancelled_at    timestamptz,
  cancel_reason   text,
  created_by      uuid,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  CHECK (end_date >= start_date),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, member_id)  REFERENCES gym.members (tenant_id, id),
  FOREIGN KEY (tenant_id, plan_id)    REFERENCES gym.membership_plans (tenant_id, id),
  FOREIGN KEY (tenant_id, invoice_id) REFERENCES gym.invoices (tenant_id, id)
);
SELECT platform.add_touch_trigger('gym', 'memberships');
SELECT gym.enable_tenant_rls('memberships');
CREATE INDEX memberships_member_idx ON gym.memberships (tenant_id, member_id, end_date DESC);
CREATE INDEX memberships_expiry_idx ON gym.memberships (tenant_id, end_date) WHERE status IN ('ACTIVE','FROZEN','UPCOMING');

CREATE TABLE gym.membership_freezes (
  id            uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id     uuid NOT NULL,
  membership_id uuid NOT NULL,
  start_date    date NOT NULL,
  end_date      date NOT NULL,
  reason        text,
  created_by    uuid,
  created_at    timestamptz NOT NULL DEFAULT now(),
  CHECK (end_date >= start_date),
  FOREIGN KEY (tenant_id, membership_id) REFERENCES gym.memberships (tenant_id, id)
);
SELECT gym.enable_tenant_rls('membership_freezes');
CREATE INDEX membership_freezes_idx ON gym.membership_freezes (tenant_id, membership_id);
