/**
 * Migration 0009 — POS: pos_config, pos_cash_sessions, pos_orders + items
 */
import type pg from 'pg'

export async function up(client: pg.PoolClient) {
  await client.query(`
    -- POS Config (one row per tenant)
    CREATE TABLE IF NOT EXISTS pos_config (
      tenant_id           INT     PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
      upi_vpa             VARCHAR(80)  NOT NULL DEFAULT '',
      upi_name            VARCHAR(80)  NOT NULL DEFAULT '',
      upi_description     VARCHAR(160) NOT NULL DEFAULT '',
      receipt_footer      TEXT         NOT NULL DEFAULT '',
      allow_cash_discount BOOLEAN      NOT NULL DEFAULT TRUE,
      require_customer    BOOLEAN      NOT NULL DEFAULT FALSE,
      updated_at          TIMESTAMPTZ  NOT NULL DEFAULT NOW()
    );

    -- Cash Sessions
    CREATE TABLE IF NOT EXISTS pos_cash_sessions (
      id               SERIAL PRIMARY KEY,
      tenant_id        INT           NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      cashier_id       INT           NOT NULL REFERENCES app_users(id),
      cashier_name     VARCHAR(80)   NOT NULL,
      opened_at        TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
      opening_balance  NUMERIC(18,2) NOT NULL DEFAULT 0,
      closed_at        TIMESTAMPTZ,
      closing_balance  NUMERIC(18,2),
      expected_balance NUMERIC(18,2),
      difference       NUMERIC(18,2),
      notes            TEXT,
      status           VARCHAR(10)   NOT NULL DEFAULT 'Open' CHECK (status IN ('Open','Closed'))
    );
    CREATE INDEX IF NOT EXISTS idx_pos_sessions_tenant   ON pos_cash_sessions(tenant_id);
    CREATE INDEX IF NOT EXISTS idx_pos_sessions_cashier  ON pos_cash_sessions(tenant_id, cashier_id);
    CREATE INDEX IF NOT EXISTS idx_pos_sessions_status   ON pos_cash_sessions(tenant_id, status);

    -- POS Orders
    CREATE TABLE IF NOT EXISTS pos_orders (
      id                 SERIAL PRIMARY KEY,
      tenant_id          INT           NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      order_no           VARCHAR(40)   NOT NULL,
      date               TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
      customer_id        INT           REFERENCES customers(id),
      customer_name      VARCHAR(120)  NOT NULL DEFAULT 'Walk-in Customer',
      cashier_id         INT           NOT NULL REFERENCES app_users(id),
      subtotal           NUMERIC(18,2) NOT NULL DEFAULT 0,
      total_discount     NUMERIC(18,2) NOT NULL DEFAULT 0,
      total_tax          NUMERIC(18,2) NOT NULL DEFAULT 0,
      grand_total        NUMERIC(18,2) NOT NULL DEFAULT 0,
      order_discount_amt NUMERIC(18,2) NOT NULL DEFAULT 0,
      amount_paid        NUMERIC(18,2) NOT NULL DEFAULT 0,
      change_amt         NUMERIC(18,2) NOT NULL DEFAULT 0,
      payment_method     VARCHAR(20)   NOT NULL DEFAULT 'Cash'
                         CHECK (payment_method IN ('Cash','Card','UPI','Credit')),
      split_payment      TEXT,
      status             VARCHAR(10)   NOT NULL DEFAULT 'Paid'
                         CHECK (status IN ('Paid','Void','Held')),
      branch_code        VARCHAR(20)   NOT NULL DEFAULT '',
      note               TEXT,
      created_at         TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
      UNIQUE (tenant_id, order_no)
    );
    CREATE INDEX IF NOT EXISTS idx_pos_orders_tenant  ON pos_orders(tenant_id);
    CREATE INDEX IF NOT EXISTS idx_pos_orders_date    ON pos_orders(tenant_id, date);
    CREATE INDEX IF NOT EXISTS idx_pos_orders_cashier ON pos_orders(tenant_id, cashier_id);
    CREATE INDEX IF NOT EXISTS idx_pos_orders_status  ON pos_orders(tenant_id, status);

    -- POS Order Items
    CREATE TABLE IF NOT EXISTS pos_order_items (
      id              SERIAL PRIMARY KEY,
      order_id        INT           NOT NULL REFERENCES pos_orders(id) ON DELETE CASCADE,
      product_id      INT           NOT NULL REFERENCES products(id),
      product_code    VARCHAR(40)   NOT NULL,
      product_name    VARCHAR(120)  NOT NULL,
      unit            VARCHAR(20)   NOT NULL DEFAULT 'pcs',
      qty             NUMERIC(14,3) NOT NULL DEFAULT 1,
      unit_price      NUMERIC(18,2) NOT NULL DEFAULT 0,
      discount_pct    NUMERIC(6,2)  NOT NULL DEFAULT 0,
      tax_pct         NUMERIC(6,2)  NOT NULL DEFAULT 0,
      discount_amount NUMERIC(18,2) NOT NULL DEFAULT 0,
      tax_amount      NUMERIC(18,2) NOT NULL DEFAULT 0,
      total           NUMERIC(18,2) NOT NULL DEFAULT 0,
      sort_order      INT           NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS idx_pos_items_order ON pos_order_items(order_id);

    -- Documents
    CREATE TABLE IF NOT EXISTS documents (
      id          SERIAL PRIMARY KEY,
      tenant_id   INT         NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      name        VARCHAR(200) NOT NULL,
      type        VARCHAR(20)  NOT NULL DEFAULT 'Other'
                  CHECK (type IN ('PDF','Image','Spreadsheet','Other')),
      size        VARCHAR(20)  NOT NULL DEFAULT '',
      uploaded_by VARCHAR(80)  NOT NULL DEFAULT '',
      uploaded_at TIMESTAMPTZ  NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_docs_tenant ON documents(tenant_id);

    -- Notifications
    CREATE TABLE IF NOT EXISTS notifications (
      id          SERIAL PRIMARY KEY,
      tenant_id   INT         NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      channel     VARCHAR(20) NOT NULL DEFAULT 'In-App'
                  CHECK (channel IN ('Email','SMS','WhatsApp','In-App')),
      subject     VARCHAR(200) NOT NULL DEFAULT '',
      status      VARCHAR(10)  NOT NULL DEFAULT 'Pending'
                  CHECK (status IN ('Sent','Pending','Failed')),
      recipient   VARCHAR(120) NOT NULL DEFAULT '',
      sent_at     TIMESTAMPTZ  NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_notif_tenant ON notifications(tenant_id);

    -- RLS
    ALTER TABLE pos_config         ENABLE ROW LEVEL SECURITY;
    ALTER TABLE pos_cash_sessions  ENABLE ROW LEVEL SECURITY;
    ALTER TABLE pos_orders         ENABLE ROW LEVEL SECURITY;
    ALTER TABLE pos_order_items    ENABLE ROW LEVEL SECURITY;
    ALTER TABLE documents          ENABLE ROW LEVEL SECURITY;
    ALTER TABLE notifications      ENABLE ROW LEVEL SECURITY;

    CREATE POLICY rls_pos_cfg      ON pos_config        USING (tenant_id = NULLIF(current_setting('app.current_tenant',TRUE),'')::INT);
    CREATE POLICY rls_pos_sessions ON pos_cash_sessions USING (tenant_id = NULLIF(current_setting('app.current_tenant',TRUE),'')::INT);
    CREATE POLICY rls_pos_orders   ON pos_orders        USING (tenant_id = NULLIF(current_setting('app.current_tenant',TRUE),'')::INT);
    CREATE POLICY rls_pos_items    ON pos_order_items   USING (
      order_id IN (SELECT id FROM pos_orders
                   WHERE tenant_id = NULLIF(current_setting('app.current_tenant',TRUE),'')::INT)
    );
    CREATE POLICY rls_docs         ON documents         USING (tenant_id = NULLIF(current_setting('app.current_tenant',TRUE),'')::INT);
    CREATE POLICY rls_notif        ON notifications     USING (tenant_id = NULLIF(current_setting('app.current_tenant',TRUE),'')::INT);
  `)
}

export async function down(client: pg.PoolClient) {
  await client.query(`
    DROP TABLE IF EXISTS notifications     CASCADE;
    DROP TABLE IF EXISTS documents         CASCADE;
    DROP TABLE IF EXISTS pos_order_items   CASCADE;
    DROP TABLE IF EXISTS pos_orders        CASCADE;
    DROP TABLE IF EXISTS pos_cash_sessions CASCADE;
    DROP TABLE IF EXISTS pos_config        CASCADE;
  `)
}
