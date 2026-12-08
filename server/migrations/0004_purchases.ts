/**
 * Migration 0004 — Purchases: purchase_orders + items
 */
import type pg from 'pg'

export async function up(client: pg.PoolClient) {
  await client.query(`
    CREATE TABLE IF NOT EXISTS purchase_orders (
      id           SERIAL PRIMARY KEY,
      tenant_id    INT           NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      po_no        VARCHAR(40)   NOT NULL,
      date         DATE          NOT NULL,
      vendor_id    INT           NOT NULL REFERENCES vendors(id),
      status       VARCHAR(20)   NOT NULL DEFAULT 'Draft'
                   CHECK (status IN ('Draft','Ordered','Received','Cancelled')),
      branch_code  VARCHAR(20)   NOT NULL DEFAULT '',
      subtotal     NUMERIC(18,2) NOT NULL DEFAULT 0,
      total_tax    NUMERIC(18,2) NOT NULL DEFAULT 0,
      grand_total  NUMERIC(18,2) NOT NULL DEFAULT 0,
      notes        TEXT          NOT NULL DEFAULT '',
      created_at   TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
      UNIQUE (tenant_id, po_no)
    );
    CREATE INDEX IF NOT EXISTS idx_po_tenant ON purchase_orders(tenant_id);
    CREATE INDEX IF NOT EXISTS idx_po_status ON purchase_orders(tenant_id, status);

    CREATE TABLE IF NOT EXISTS purchase_order_items (
      id           SERIAL PRIMARY KEY,
      po_id        INT           NOT NULL REFERENCES purchase_orders(id) ON DELETE CASCADE,
      product_name VARCHAR(120)  NOT NULL,
      qty          NUMERIC(14,3) NOT NULL DEFAULT 1,
      unit         VARCHAR(20)   NOT NULL DEFAULT 'pcs',
      unit_price   NUMERIC(18,2) NOT NULL DEFAULT 0,
      tax_pct      NUMERIC(6,2)  NOT NULL DEFAULT 0,
      amount       NUMERIC(18,2) NOT NULL DEFAULT 0,
      tax_amount   NUMERIC(18,2) NOT NULL DEFAULT 0,
      total        NUMERIC(18,2) NOT NULL DEFAULT 0,
      sort_order   INT           NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS idx_po_items_po ON purchase_order_items(po_id);

    ALTER TABLE purchase_orders      ENABLE ROW LEVEL SECURITY;
    ALTER TABLE purchase_order_items ENABLE ROW LEVEL SECURITY;

    CREATE POLICY rls_po      ON purchase_orders      USING (tenant_id = NULLIF(current_setting('app.current_tenant',TRUE),'')::INT);
    CREATE POLICY rls_po_items ON purchase_order_items USING (
      po_id IN (SELECT id FROM purchase_orders
                WHERE tenant_id = NULLIF(current_setting('app.current_tenant',TRUE),'')::INT)
    );
  `)
}

export async function down(client: pg.PoolClient) {
  await client.query(`
    DROP TABLE IF EXISTS purchase_order_items CASCADE;
    DROP TABLE IF EXISTS purchase_orders      CASCADE;
  `)
}
