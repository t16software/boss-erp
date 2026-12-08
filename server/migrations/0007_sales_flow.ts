/**
 * Migration 0007 — Sales Flow: Proposal → Packing List → Delivery Voucher → Sales Invoice → Credit Note → Proforma Invoice
 */
import type pg from 'pg'

export async function up(client: pg.PoolClient) {
  await client.query(`
    -- Proposals
    CREATE TABLE IF NOT EXISTS proposals (
      id              SERIAL PRIMARY KEY,
      tenant_id       INT           NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      prop_no         VARCHAR(40)   NOT NULL,
      date            DATE          NOT NULL,
      valid_until     DATE          NOT NULL,
      customer_id     INT           NOT NULL REFERENCES customers(id),
      branch_code     VARCHAR(20)   NOT NULL DEFAULT '',
      subtotal        NUMERIC(18,2) NOT NULL DEFAULT 0,
      total_discount  NUMERIC(18,2) NOT NULL DEFAULT 0,
      total_tax       NUMERIC(18,2) NOT NULL DEFAULT 0,
      grand_total     NUMERIC(18,2) NOT NULL DEFAULT 0,
      notes           TEXT          NOT NULL DEFAULT '',
      status          VARCHAR(20)   NOT NULL DEFAULT 'Draft'
                      CHECK (status IN ('Draft','Sent','Accepted','Rejected','Cancelled')),
      created_at      TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
      UNIQUE (tenant_id, prop_no)
    );

    CREATE TABLE IF NOT EXISTS proposal_items (
      id              SERIAL PRIMARY KEY,
      proposal_id     INT           NOT NULL REFERENCES proposals(id) ON DELETE CASCADE,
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

    -- Packing Lists
    CREATE TABLE IF NOT EXISTS packing_lists (
      id          SERIAL PRIMARY KEY,
      tenant_id   INT         NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      pl_no       VARCHAR(40) NOT NULL,
      date        DATE        NOT NULL,
      proposal_id INT         REFERENCES proposals(id),
      customer_id INT         NOT NULL REFERENCES customers(id),
      branch_code VARCHAR(20) NOT NULL DEFAULT '',
      notes       TEXT        NOT NULL DEFAULT '',
      status      VARCHAR(20) NOT NULL DEFAULT 'Draft'
                  CHECK (status IN ('Draft','Packed','Dispatched','Cancelled')),
      created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE (tenant_id, pl_no)
    );

    CREATE TABLE IF NOT EXISTS packing_list_items (
      id          SERIAL PRIMARY KEY,
      pl_id       INT           NOT NULL REFERENCES packing_lists(id) ON DELETE CASCADE,
      product_name VARCHAR(120) NOT NULL,
      qty         NUMERIC(14,3) NOT NULL DEFAULT 1,
      unit        VARCHAR(20)   NOT NULL DEFAULT 'pcs',
      packed_qty  NUMERIC(14,3) NOT NULL DEFAULT 0,
      sort_order  INT           NOT NULL DEFAULT 0
    );

    -- Delivery Vouchers
    CREATE TABLE IF NOT EXISTS delivery_vouchers (
      id               SERIAL PRIMARY KEY,
      tenant_id        INT         NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      dv_no            VARCHAR(40) NOT NULL,
      date             DATE        NOT NULL,
      pl_id            INT         REFERENCES packing_lists(id),
      customer_id      INT         NOT NULL REFERENCES customers(id),
      branch_code      VARCHAR(20) NOT NULL DEFAULT '',
      delivery_address TEXT        NOT NULL DEFAULT '',
      notes            TEXT        NOT NULL DEFAULT '',
      status           VARCHAR(20) NOT NULL DEFAULT 'Draft'
                       CHECK (status IN ('Draft','In Transit','Delivered','Cancelled')),
      created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE (tenant_id, dv_no)
    );

    -- Sales Invoices
    CREATE TABLE IF NOT EXISTS sales_invoices (
      id              SERIAL PRIMARY KEY,
      tenant_id       INT           NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      sinv_no         VARCHAR(40)   NOT NULL,
      date            DATE          NOT NULL,
      due_date        DATE          NOT NULL,
      dv_id           INT           REFERENCES delivery_vouchers(id),
      customer_id     INT           NOT NULL REFERENCES customers(id),
      branch_code     VARCHAR(20)   NOT NULL DEFAULT '',
      subtotal        NUMERIC(18,2) NOT NULL DEFAULT 0,
      total_discount  NUMERIC(18,2) NOT NULL DEFAULT 0,
      total_tax       NUMERIC(18,2) NOT NULL DEFAULT 0,
      grand_total     NUMERIC(18,2) NOT NULL DEFAULT 0,
      notes           TEXT          NOT NULL DEFAULT '',
      status          VARCHAR(20)   NOT NULL DEFAULT 'Draft'
                      CHECK (status IN ('Draft','Posted','Paid','Overdue','Cancelled')),
      created_at      TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
      UNIQUE (tenant_id, sinv_no)
    );

    CREATE TABLE IF NOT EXISTS sales_invoice_items (
      id              SERIAL PRIMARY KEY,
      sinv_id         INT           NOT NULL REFERENCES sales_invoices(id) ON DELETE CASCADE,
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

    -- Credit Notes
    CREATE TABLE IF NOT EXISTS credit_notes (
      id          SERIAL PRIMARY KEY,
      tenant_id   INT           NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      cn_no       VARCHAR(40)   NOT NULL,
      date        DATE          NOT NULL,
      sinv_id     INT           REFERENCES sales_invoices(id),
      customer_id INT           NOT NULL REFERENCES customers(id),
      branch_code VARCHAR(20)   NOT NULL DEFAULT '',
      reason      TEXT          NOT NULL DEFAULT '',
      amount      NUMERIC(18,2) NOT NULL DEFAULT 0,
      notes       TEXT          NOT NULL DEFAULT '',
      status      VARCHAR(20)   NOT NULL DEFAULT 'Draft'
                  CHECK (status IN ('Draft','Issued','Settled','Cancelled')),
      created_at  TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
      UNIQUE (tenant_id, cn_no)
    );

    -- Proforma Invoices
    CREATE TABLE IF NOT EXISTS proforma_invoices (
      id              SERIAL PRIMARY KEY,
      tenant_id       INT           NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      pi_no           VARCHAR(40)   NOT NULL,
      date            DATE          NOT NULL,
      proposal_id     INT           REFERENCES proposals(id),
      customer_id     INT           NOT NULL REFERENCES customers(id),
      branch_code     VARCHAR(20)   NOT NULL DEFAULT '',
      subtotal        NUMERIC(18,2) NOT NULL DEFAULT 0,
      total_discount  NUMERIC(18,2) NOT NULL DEFAULT 0,
      total_tax       NUMERIC(18,2) NOT NULL DEFAULT 0,
      grand_total     NUMERIC(18,2) NOT NULL DEFAULT 0,
      notes           TEXT          NOT NULL DEFAULT '',
      status          VARCHAR(20)   NOT NULL DEFAULT 'Draft'
                      CHECK (status IN ('Draft','Sent','Converted','Cancelled')),
      created_at      TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
      UNIQUE (tenant_id, pi_no)
    );

    CREATE TABLE IF NOT EXISTS proforma_invoice_items (
      id              SERIAL PRIMARY KEY,
      pi_id           INT           NOT NULL REFERENCES proforma_invoices(id) ON DELETE CASCADE,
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

    -- RLS
    ALTER TABLE proposals             ENABLE ROW LEVEL SECURITY;
    ALTER TABLE packing_lists         ENABLE ROW LEVEL SECURITY;
    ALTER TABLE delivery_vouchers     ENABLE ROW LEVEL SECURITY;
    ALTER TABLE sales_invoices        ENABLE ROW LEVEL SECURITY;
    ALTER TABLE credit_notes          ENABLE ROW LEVEL SECURITY;
    ALTER TABLE proforma_invoices     ENABLE ROW LEVEL SECURITY;

    CREATE POLICY rls_proposals   ON proposals         USING (tenant_id = NULLIF(current_setting('app.current_tenant',TRUE),'')::INT);
    CREATE POLICY rls_pl          ON packing_lists      USING (tenant_id = NULLIF(current_setting('app.current_tenant',TRUE),'')::INT);
    CREATE POLICY rls_dv          ON delivery_vouchers  USING (tenant_id = NULLIF(current_setting('app.current_tenant',TRUE),'')::INT);
    CREATE POLICY rls_sinv        ON sales_invoices     USING (tenant_id = NULLIF(current_setting('app.current_tenant',TRUE),'')::INT);
    CREATE POLICY rls_cn          ON credit_notes       USING (tenant_id = NULLIF(current_setting('app.current_tenant',TRUE),'')::INT);
    CREATE POLICY rls_proforma    ON proforma_invoices  USING (tenant_id = NULLIF(current_setting('app.current_tenant',TRUE),'')::INT);
  `)
}

export async function down(client: pg.PoolClient) {
  await client.query(`
    DROP TABLE IF EXISTS proforma_invoice_items CASCADE;
    DROP TABLE IF EXISTS proforma_invoices      CASCADE;
    DROP TABLE IF EXISTS credit_notes           CASCADE;
    DROP TABLE IF EXISTS sales_invoice_items    CASCADE;
    DROP TABLE IF EXISTS sales_invoices         CASCADE;
    DROP TABLE IF EXISTS delivery_vouchers      CASCADE;
    DROP TABLE IF EXISTS packing_list_items     CASCADE;
    DROP TABLE IF EXISTS packing_lists          CASCADE;
    DROP TABLE IF EXISTS proposal_items         CASCADE;
    DROP TABLE IF EXISTS proposals              CASCADE;
  `)
}
