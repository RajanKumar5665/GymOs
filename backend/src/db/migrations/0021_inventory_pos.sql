CREATE TABLE gym.products (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id uuid NOT NULL,
  sku text NOT NULL,
  name text NOT NULL,
  hsn text,
  price_paise bigint NOT NULL CHECK (price_paise BETWEEN 1 AND 1000000000),
  gst_rate_bp integer NOT NULL CHECK (gst_rate_bp IN (0,500,1200,1800,2800)),
  active boolean NOT NULL DEFAULT true,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, sku)
);
SELECT gym.enable_tenant_rls('products');

CREATE TABLE gym.product_stock (
  tenant_id uuid NOT NULL,
  branch_id uuid NOT NULL,
  product_id uuid NOT NULL,
  quantity integer NOT NULL DEFAULT 0 CHECK (quantity BETWEEN 0 AND 1000000),
  PRIMARY KEY (tenant_id, branch_id, product_id),
  FOREIGN KEY (tenant_id, branch_id) REFERENCES gym.branches (tenant_id, id),
  FOREIGN KEY (tenant_id, product_id) REFERENCES gym.products (tenant_id, id)
);
SELECT gym.enable_tenant_rls('product_stock');

CREATE TABLE gym.stock_movements (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id uuid NOT NULL,
  branch_id uuid NOT NULL,
  product_id uuid NOT NULL,
  delta integer NOT NULL CHECK (delta <> 0),
  reason text NOT NULL,
  invoice_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, branch_id, product_id) REFERENCES gym.product_stock (tenant_id, branch_id, product_id),
  FOREIGN KEY (tenant_id, invoice_id) REFERENCES gym.invoices (tenant_id, id)
);
CREATE INDEX stock_movements_history_idx ON gym.stock_movements (tenant_id, branch_id, created_at DESC, id DESC);
SELECT gym.enable_tenant_rls('stock_movements');

CREATE TABLE gym.pos_checkouts (
  tenant_id uuid NOT NULL,
  request_id uuid NOT NULL,
  branch_id uuid NOT NULL,
  digest text NOT NULL,
  invoice_id uuid,
  PRIMARY KEY (tenant_id, request_id),
  FOREIGN KEY (tenant_id, branch_id) REFERENCES gym.branches (tenant_id, id),
  FOREIGN KEY (tenant_id, invoice_id) REFERENCES gym.invoices (tenant_id, id)
);
SELECT gym.enable_tenant_rls('pos_checkouts');

INSERT INTO gym.role_permissions (tenant_id, role_id, permission)
SELECT r.tenant_id, r.id, p.permission FROM gym.roles r
CROSS JOIN (VALUES ('inventory.manage'), ('pos.sell')) AS p(permission)
WHERE r.is_system AND (r.key IN ('OWNER','MANAGER') OR (r.key = 'FRONT_DESK' AND p.permission = 'pos.sell'))
ON CONFLICT DO NOTHING;

UPDATE platform.module_catalog SET release_state = 'BETA'
WHERE key IN ('inventory','pos') AND release_state = 'COMING_SOON';
INSERT INTO platform.module_dependencies (module_key, requires_key) VALUES
  ('inventory','branches'), ('pos','inventory'), ('pos','billing')
ON CONFLICT DO NOTHING;
