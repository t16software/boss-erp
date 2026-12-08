/**
 * Migration 0006 — Purchase Flow: PR → PQ → PF Order → GRN → P.Invoice → Debit Note
 */
import type pg from 'pg'

export async function up(client: pg.PoolClient) {
  await client.query(`
    -- Purchase Requests
    CREATE TABLE IF NOT EXISTS purchase_requests (
      id           SERIAL PRIMARY KEY,
      tenant_id    INT         NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      pr_no        VARCHAR(40) NOT NULL,
      date         DATE        NOT NULL,
      requested_by VARCHAR(80) NOT NULL DEFAULT '',
      department   VARCHAR(80) NOT NULL DEFAULT '',
      branch_code  VARCHAR(20) NOT NULL DEFAULT '',
      notes        TEXT        NOT NULL DEFAULT '',
      status       VARCHAR(30) NOT NULL DEFAULT 'Draft'
                   CHECK (status IN ('Draft','Pending Approval','Approved','Rejected','Cancelled')),
      created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE (tenant_id, pr_no)
    );

    CREATE TABLE IF NOT EXISTS purchase_request_items (
      id           SERIAL PRIMARY KEY,
      pr_id        INT           NOT NULL REFERENCES purchase_requests(id) ON DELETE CASCADE,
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

    -- Purchase Quotations
    CREATE TABLE IF NOT EXISTS purchase_quotations (
      id          SERIAL PRIMARY KEY,
      tenant_id   INT           NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      pq_no       VARCHAR(40)   NOT NULL,
      date        DATE          NOT NULL,
      pr_id       INT           REFERENCES purchase_requests(id),
      vendor_id   INT           NOT NULL REFERENCES vendors(id),
      branch_code VARCHAR(20)   NOT NULL DEFAULT '',
      subtotal    NUMERIC(18,2) NOT NULL DEFAULT 0,
      total_tax   NUMERIC(18,2) NOT NULL DEFAULT 0,
      grand_total NUMERIC(18,2) NOT NULL DEFAULT 0,
      notes       TEXT          NOT NULL DEFAULT '',
      status      VARCHAR(20)   NOT NULL DEFAULT 'Draft'
                  CHECK (status IN ('Draft','Sent','Accepted','Rejected','Cancelled')),
      created_at  TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
      UNIQUE (tenant_id, pq_no)
    );

    CREATE TABLE IF NOT EXISTS purchase_quotation_items (
      id           SERIAL PRIMARY KEY,
      pq_id        INT           NOT NULL REFERENCES purchase_quotations(id) ON DELETE CASCADE,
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

    -- Purchase Flow Orders
    CREATE TABLE IF NOT EXISTS purchase_flow_orders (
      id          SERIAL PRIMARY KEY,
      tenant_id   INT           NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      pf_po_no    VARCHAR(40)   NOT NULL,
      date        DATE          NOT NULL,
      pq_id       INT           REFERENCES purchase_quotations(id),
      vendor_id   INT           NOT NULL REFERENCES vendors(id),
      branch_code VARCHAR(20)   NOT NULL DEFAULT '',
      subtotal    NUMERIC(18,2) NOT NULL DEFAULT 0,
      total_tax   NUMERIC(18,2) NOT NULL DEFAULT 0,
      grand_total NUMERIC(18,2) NOT NULL DEFAULT 0,
      notes       TEXT          NOT NULL DEFAULT '',
      status      VARCHAR(20)   NOT NULL DEFAULT 'Draft'
                  CHECK (status IN ('Draft','Approved','Sent','Executed','Cancelled')),
      created_at  TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
      UNIQUE (tenant_id, pf_po_no)
    );

    CREATE TABLE IF NOT EXISTS purchase_flow_order_items (
      id           SERIAL PRIMARY KEY,
      pf_po_id     INT           NOT NULL REFERENCES purchase_flow_orders(id) ON DELETE CASCADE,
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

    -- Goods Receive Notes
    CREATE TABLE IF NOT EXISTS grns (
      id          SERIAL PRIMARY KEY,
      tenant_id   INT         NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      grn_no      VARCHAR(40) NOT NULL,
      date        DATE        NOT NULL,
      pf_po_id    INT         REFERENCES purchase_flow_orders(id),
      vendor_id   INT         NOT NULL REFERENCES vendors(id),
      branch_code VARCHAR(20) NOT NULL DEFAULT '',
      notes       TEXT        NOT NULL DEFAULT '',
      status      VARCHAR(20) NOT NULL DEFAULT 'Draft'
                  CHECK (status IN ('Draft','Received','Partial','Cancelled')),
      created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE (tenant_id, grn_no)
    );

    CREATE TABLE IF NOT EXISTS grn_items (
      id           SERIAL PRIMARY KEY,
      grn_id       INT           NOT NULL REFERENCES grns(id) ON DELETE CASCADE,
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

    -- Purchase Invoices
    CREATE TABLE IF NOT EXISTS purchase_invoices (
      id          SERIAL PRIMARY KEY,
      tenant_id   INT           NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      pinv_no     VARCHAR(40)   NOT NULL,
      date        DATE          NOT NULL,
      due_date    DATE          NOT NULL,
      grn_id      INT           REFERENCES grns(id),
      vendor_id   INT           NOT NULL REFERENCES vendors(id),
      branch_code VARCHAR(20)   NOT NULL DEFAULT '',
      subtotal    NUMERIC(18,2) NOT NULL DEFAULT 0,
      total_tax   NUMERIC(18,2) NOT NULL DEFAULT 0,
      grand_total NUMERIC(18,2) NOT NULL DEFAULT 0,
      notes       TEXT          NOT NULL DEFAULT '',
      status      VARCHAR(20)   NOT NULL DEFAULT 'Draft'
                  CHECK (status IN ('Draft','Posted','Paid','Overdue','Cancelled')),
      created_at  TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
      UNIQUE (tenant_id, pinv_no)
    );

    CREATE TABLE IF NOT EXISTS purchase_invoice_items (
      id           SERIAL PRIMARY KEY,
      pinv_id      INT           NOT NULL REFERENCES purchase_invoices(id) ON DELETE CASCADE,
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

    -- Debit Notes
    CREATE TABLE IF NOT EXISTS debit_notes (
      id          SERIAL PRIMARY KEY,
      tenant_id   INT           NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      dn_no       VARCHAR(40)   NOT NULL,
      date        DATE          NOT NULL,
      pinv_id     INT           REFERENCES purchase_invoices(id),
      vendor_id   INT           NOT NULL REFERENCES vendors(id),
      branch_code VARCHAR(20)   NOT NULL DEFAULT '',
      reason      TEXT          NOT NULL DEFAULT '',
      amount      NUMERIC(18,2) NOT NULL DEFAULT 0,
      notes       TEXT          NOT NULL DEFAULT '',
      status      VARCHAR(20)   NOT NULL DEFAULT 'Draft'
                  CHECK (status IN ('Draft','Issued','Settled','Cancelled')),
      created_at  TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
      UNIQUE (tenant_id, dn_no)
    );

    -- RLS for all purchase flow tables
    ALTER TABLE purchase_requests        ENABLE ROW LEVEL SECURITY;
    ALTER TABLE purchase_request_items   ENABLE ROW LEVEL SECURITY;
    ALTER TABLE purchase_quotations      ENABLE ROW LEVEL SECURITY;
    ALTER TABLE purchase_quotation_items ENABLE ROW LEVEL SECURITY;
    ALTER TABLE purchase_flow_orders     ENABLE ROW LEVEL SECURITY;
    ALTER TABLE purchase_flow_order_items ENABLE ROW LEVEL SECURITY;
    ALTER TABLE grns                     ENABLE ROW LEVEL SECURITY;
    ALTER TABLE grn_items                ENABLE ROW LEVEL SECURITY;
    ALTER TABLE purchase_invoices        ENABLE ROW LEVEL SECURITY;
    ALTER TABLE purchase_invoice_items   ENABLE ROW LEVEL SECURITY;
    ALTER TABLE debit_notes              ENABLE ROW LEVEL SECURITY;

    CREATE POLICY rls_pr    ON purchase_requests     USING (tenant_id = NULLIF(current_setting('app.current_tenant',TRUE),'')::INT);
    CREATE POLICY rls_pq    ON purchase_quotations   USING (tenant_id = NULLIF(current_setting('app.current_tenant',TRUE),'')::INT);
    CREATE POLICY rls_pfpo  ON purchase_flow_orders  USING (tenant_id = NULLIF(current_setting('app.current_tenant',TRUE),'')::INT);
    CREATE POLICY rls_grn   ON grns                  USING (tenant_id = NULLIF(current_setting('app.current_tenant',TRUE),'')::INT);
    CREATE POLICY rls_pinv  ON purchase_invoices     USING (tenant_id = NULLIF(current_setting('app.current_tenant',TRUE),'')::INT);
    CREATE POLICY rls_dn    ON debit_notes           USING (tenant_id = NULLIF(current_setting('app.current_tenant',TRUE),'')::INT);
  `)
}

export async function down(client: pg.PoolClient) {
  await client.query(`
    DROP TABLE IF EXISTS debit_notes              CASCADE;
    DROP TABLE IF EXISTS purchase_invoice_items   CASCADE;
    DROP TABLE IF EXISTS purchase_invoices        CASCADE;
    DROP TABLE IF EXISTS grn_items                CASCADE;
    DROP TABLE IF EXISTS grns                     CASCADE;
    DROP TABLE IF EXISTS purchase_flow_order_items CASCADE;
    DROP TABLE IF EXISTS purchase_flow_orders     CASCADE;
    DROP TABLE IF EXISTS purchase_quotation_items CASCADE;
    DROP TABLE IF EXISTS purchase_quotations      CASCADE;
    DROP TABLE IF EXISTS purchase_request_items   CASCADE;
    DROP TABLE IF EXISTS purchase_requests        CASCADE;
  `)
}
