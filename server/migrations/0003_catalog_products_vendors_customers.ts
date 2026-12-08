/**
 * Migration 0003 — Catalogue: product_categories, products, vendors, customers, customer_groups
 */
import type pg from 'pg'

export async function up(client: pg.PoolClient) {
  await client.query(`
    -- ── Product Categories ────────────────────────────────────────────────────
    CREATE TABLE IF NOT EXISTS product_categories (
      id         SERIAL PRIMARY KEY,
      tenant_id  INT         NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      name       VARCHAR(80) NOT NULL,
      color      VARCHAR(10) NOT NULL DEFAULT '#64748b',
      UNIQUE (tenant_id, name)
    );
    CREATE INDEX IF NOT EXISTS idx_prod_cat_tenant ON product_categories(tenant_id);

    -- ── Products ──────────────────────────────────────────────────────────────
    CREATE TABLE IF NOT EXISTS products (
      id              SERIAL PRIMARY KEY,
      tenant_id       INT           NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      code            VARCHAR(40)   NOT NULL,
      name            VARCHAR(120)  NOT NULL,
      type            VARCHAR(30)   NOT NULL DEFAULT 'Goods'
                      CHECK (type IN ('Goods','Service','Raw Material','Finished Goods')),
      category_id     INT           REFERENCES product_categories(id) ON DELETE SET NULL,
      unit            VARCHAR(20)   NOT NULL DEFAULT 'pcs',
      purchase_price  NUMERIC(18,2) NOT NULL DEFAULT 0,
      selling_price   NUMERIC(18,2) NOT NULL DEFAULT 0,
      tax_pct         NUMERIC(6,2)  NOT NULL DEFAULT 0,
      hsn             VARCHAR(20)   NOT NULL DEFAULT '',
      stock_qty       NUMERIC(14,3) NOT NULL DEFAULT 0,
      reorder_level   NUMERIC(14,3) NOT NULL DEFAULT 0,
      description     TEXT,
      status          VARCHAR(20)   NOT NULL DEFAULT 'Active' CHECK (status IN ('Active','Inactive')),
      created_at      TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
      UNIQUE (tenant_id, code)
    );
    CREATE INDEX IF NOT EXISTS idx_products_tenant   ON products(tenant_id);
    CREATE INDEX IF NOT EXISTS idx_products_status   ON products(tenant_id, status);

    -- ── Vendors ───────────────────────────────────────────────────────────────
    CREATE TABLE IF NOT EXISTS vendors (
      id            SERIAL PRIMARY KEY,
      tenant_id     INT          NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      code          VARCHAR(40)  NOT NULL,
      name          VARCHAR(120) NOT NULL,
      contact       VARCHAR(120) NOT NULL DEFAULT '',
      email         VARCHAR(120) NOT NULL DEFAULT '',
      phone         VARCHAR(30)  NOT NULL DEFAULT '',
      address       TEXT         NOT NULL DEFAULT '',
      gst_no        VARCHAR(20)  NOT NULL DEFAULT '',
      payment_terms VARCHAR(60)  NOT NULL DEFAULT 'Net 30',
      status        VARCHAR(20)  NOT NULL DEFAULT 'Active' CHECK (status IN ('Active','Inactive')),
      created_at    TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
      UNIQUE (tenant_id, code)
    );
    CREATE INDEX IF NOT EXISTS idx_vendors_tenant ON vendors(tenant_id);

    -- ── Customer Groups ───────────────────────────────────────────────────────
    CREATE TABLE IF NOT EXISTS customer_groups (
      id            SERIAL PRIMARY KEY,
      tenant_id     INT           NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      name          VARCHAR(80)   NOT NULL,
      payment_terms VARCHAR(60)   NOT NULL DEFAULT 'Immediate',
      credit_limit  NUMERIC(18,2) NOT NULL DEFAULT 0,
      color         VARCHAR(10)   NOT NULL DEFAULT '#64748b',
      description   TEXT          NOT NULL DEFAULT '',
      UNIQUE (tenant_id, name)
    );
    CREATE INDEX IF NOT EXISTS idx_cust_groups_tenant ON customer_groups(tenant_id);

    -- ── Customers ─────────────────────────────────────────────────────────────
    CREATE TABLE IF NOT EXISTS customers (
      id            SERIAL PRIMARY KEY,
      tenant_id     INT           NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      code          VARCHAR(40)   NOT NULL,
      name          VARCHAR(120)  NOT NULL,
      cust_group    VARCHAR(80)   NOT NULL DEFAULT 'Retail',
      contact       VARCHAR(120)  NOT NULL DEFAULT '',
      email         VARCHAR(120)  NOT NULL DEFAULT '',
      phone         VARCHAR(30)   NOT NULL DEFAULT '',
      address       TEXT          NOT NULL DEFAULT '',
      gst_no        VARCHAR(20)   NOT NULL DEFAULT '',
      credit_limit  NUMERIC(18,2) NOT NULL DEFAULT 0,
      payment_terms VARCHAR(60)   NOT NULL DEFAULT 'Immediate',
      status        VARCHAR(20)   NOT NULL DEFAULT 'Active' CHECK (status IN ('Active','Inactive')),
      created_at    TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
      UNIQUE (tenant_id, code)
    );
    CREATE INDEX IF NOT EXISTS idx_customers_tenant ON customers(tenant_id);
    CREATE INDEX IF NOT EXISTS idx_customers_status ON customers(tenant_id, status);

    -- RLS
    ALTER TABLE product_categories ENABLE ROW LEVEL SECURITY;
    ALTER TABLE products           ENABLE ROW LEVEL SECURITY;
    ALTER TABLE vendors            ENABLE ROW LEVEL SECURITY;
    ALTER TABLE customer_groups    ENABLE ROW LEVEL SECURITY;
    ALTER TABLE customers          ENABLE ROW LEVEL SECURITY;

    CREATE POLICY rls_prod_cat    ON product_categories USING (tenant_id = NULLIF(current_setting('app.current_tenant',TRUE),'')::INT);
    CREATE POLICY rls_products    ON products           USING (tenant_id = NULLIF(current_setting('app.current_tenant',TRUE),'')::INT);
    CREATE POLICY rls_vendors     ON vendors            USING (tenant_id = NULLIF(current_setting('app.current_tenant',TRUE),'')::INT);
    CREATE POLICY rls_cust_groups ON customer_groups    USING (tenant_id = NULLIF(current_setting('app.current_tenant',TRUE),'')::INT);
    CREATE POLICY rls_customers   ON customers          USING (tenant_id = NULLIF(current_setting('app.current_tenant',TRUE),'')::INT);
  `)
}

export async function down(client: pg.PoolClient) {
  await client.query(`
    DROP TABLE IF EXISTS customers          CASCADE;
    DROP TABLE IF EXISTS customer_groups    CASCADE;
    DROP TABLE IF EXISTS vendors            CASCADE;
    DROP TABLE IF EXISTS products           CASCADE;
    DROP TABLE IF EXISTS product_categories CASCADE;
  `)
}
