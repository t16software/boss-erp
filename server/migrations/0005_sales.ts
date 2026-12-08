/**
 * Migration 0005 — Sales: sales_orders + items
 */
import type pg from 'pg'

export async function up(client: pg.PoolClient) {
  await client.query(`
    CREATE TABLE IF NOT EXISTS sales_orders (
      id              SERIAL PRIMARY KEY,
      tenant_id       INT           NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      so_no           VARCHAR(40)   NOT NULL,
      date            DATE          NOT NULL,
      customer_id     INT           NOT NULL REFERENCES customers(id),
      status          VARCHAR(20)   NOT NULL DEFAULT 'Draft'
                      CHECK (status IN ('Draft','Confirmed','Shipped','Invoiced','Cancelled')),
      branch_code     VARCHAR(20)   NOT NULL DEFAULT '',
      subtotal        NUMERIC(18,2) NOT NULL DEFAULT 0,
      total_discount  NUMERIC(18,2) NOT NULL DEFAULT 0,
      total_tax       NUMERIC(18,2) NOT NULL DEFAULT 0,
      grand_total     NUMERIC(18,2) NOT NULL DEFAULT 0,
      notes           TEXT          NOT NULL DEFAULT '',
      created_at      TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
      UNIQUE (tenant_id, so_no)
    );
    CREATE INDEX IF NOT EXISTS idx_so_tenant ON sales_orders(tenant_id);
    CREATE INDEX IF NOT EXISTS idx_so_status ON sales_orders(tenant_id, status);

    CREATE TABLE IF NOT EXISTS sales_order_items (
      id              SERIAL PRIMARY KEY,
      so_id           INT           NOT NULL REFERENCES sales_orders(id) ON DELETE CASCADE,
      product_name    VARCHAR(120)  NOT NULL,
      qty             NUMERIC(14,3) NOT NULL DEFAULT 1,
      unit            VARCHAR(20)   NOT NULL DEFAULT 'pcs',
      unit_price      NUMERIC(18,2) NOT NULL DEFAULT 0,
      discount_pct    NUMERIC(6,2)  NOT NULL DEFAULT 0,
      tax_pct         NUMERIC(6,2)  NOT NULL DEFAULT 0,
      amount          NUMERIC(18,2) NOT NULL DEFAULT 0,
      discount_amount NUMERIC(18,2) NOT NULL DEFAULT 0,
      tax_amount      NUMERIC(18,2) NOT NULL DEFAULT 0,
      total           NUMERIC(18,2) NOT NULL DEFAULT 0,
      sort_order      INT           NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS idx_so_items_so ON sales_order_items(so_id);

    ALTER TABLE sales_orders      ENABLE ROW LEVEL SECURITY;
    ALTER TABLE sales_order_items ENABLE ROW LEVEL SECURITY;

    CREATE POLICY rls_so       ON sales_orders      USING (tenant_id = NULLIF(current_setting('app.current_tenant',TRUE),'')::INT);
    CREATE POLICY rls_so_items ON sales_order_items USING (
      so_id IN (SELECT id FROM sales_orders
                WHERE tenant_id = NULLIF(current_setting('app.current_tenant',TRUE),'')::INT)
    );
  `)
}

export async function down(client: pg.PoolClient) {
  await client.query(`
    DROP TABLE IF EXISTS sales_order_items CASCADE;
    DROP TABLE IF EXISTS sales_orders      CASCADE;
  `)
}
