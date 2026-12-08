/**
 * Migration 0008 — Inventory: stock_locations, stock_movements, stock_adjustments
 */
import type pg from 'pg'

export async function up(client: pg.PoolClient) {
  await client.query(`
    -- Stock Locations
    CREATE TABLE IF NOT EXISTS stock_locations (
      id         SERIAL PRIMARY KEY,
      tenant_id  INT         NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      code       VARCHAR(20) NOT NULL,
      name       VARCHAR(80) NOT NULL,
      type       VARCHAR(20) NOT NULL DEFAULT 'Warehouse'
                 CHECK (type IN ('Warehouse','Store','Godown','Transit')),
      address    TEXT        NOT NULL DEFAULT '',
      status     VARCHAR(20) NOT NULL DEFAULT 'Active' CHECK (status IN ('Active','Inactive')),
      UNIQUE (tenant_id, code)
    );
    CREATE INDEX IF NOT EXISTS idx_stock_loc_tenant ON stock_locations(tenant_id);

    -- Stock Movements
    CREATE TABLE IF NOT EXISTS stock_movements (
      id               SERIAL PRIMARY KEY,
      tenant_id        INT           NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      mov_no           VARCHAR(40)   NOT NULL,
      date             DATE          NOT NULL,
      type             VARCHAR(30)   NOT NULL
                       CHECK (type IN (
                         'Purchase Receipt','Sales Delivery','Transfer In','Transfer Out',
                         'Opening Stock','Adjustment In','Adjustment Out',
                         'Production In','Production Out'
                       )),
      product_id       INT           NOT NULL REFERENCES products(id),
      product_code     VARCHAR(40)   NOT NULL,
      product_name     VARCHAR(120)  NOT NULL,
      unit             VARCHAR(20)   NOT NULL DEFAULT 'pcs',
      qty              NUMERIC(14,3) NOT NULL DEFAULT 0,
      unit_cost        NUMERIC(18,2) NOT NULL DEFAULT 0,
      total_cost       NUMERIC(18,2) NOT NULL DEFAULT 0,
      from_location_id INT           REFERENCES stock_locations(id),
      to_location_id   INT           REFERENCES stock_locations(id),
      reference_no     VARCHAR(60)   NOT NULL DEFAULT '',
      branch_code      VARCHAR(20)   NOT NULL DEFAULT '',
      notes            TEXT          NOT NULL DEFAULT '',
      created_at       TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
      UNIQUE (tenant_id, mov_no)
    );
    CREATE INDEX IF NOT EXISTS idx_stock_mov_tenant  ON stock_movements(tenant_id);
    CREATE INDEX IF NOT EXISTS idx_stock_mov_product ON stock_movements(tenant_id, product_id);
    CREATE INDEX IF NOT EXISTS idx_stock_mov_date    ON stock_movements(tenant_id, date);

    -- Stock Adjustments
    CREATE TABLE IF NOT EXISTS stock_adjustments (
      id                  SERIAL PRIMARY KEY,
      tenant_id           INT           NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      adj_no              VARCHAR(40)   NOT NULL,
      date                DATE          NOT NULL,
      location_id         INT           NOT NULL REFERENCES stock_locations(id),
      reason              VARCHAR(40)   NOT NULL
                          CHECK (reason IN (
                            'Physical Count','Damage / Expiry','Theft / Loss',
                            'Correction','Opening Balance','Other'
                          )),
      status              VARCHAR(20)   NOT NULL DEFAULT 'Draft'
                          CHECK (status IN ('Draft','Posted','Rejected')),
      total_variance_cost NUMERIC(18,2) NOT NULL DEFAULT 0,
      approved_by         VARCHAR(80),
      notes               TEXT          NOT NULL DEFAULT '',
      branch_code         VARCHAR(20)   NOT NULL DEFAULT '',
      created_at          TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
      UNIQUE (tenant_id, adj_no)
    );

    CREATE TABLE IF NOT EXISTS stock_adjustment_items (
      id              SERIAL PRIMARY KEY,
      adj_id          INT           NOT NULL REFERENCES stock_adjustments(id) ON DELETE CASCADE,
      product_id      INT           NOT NULL REFERENCES products(id),
      product_code    VARCHAR(40)   NOT NULL,
      product_name    VARCHAR(120)  NOT NULL,
      unit            VARCHAR(20)   NOT NULL DEFAULT 'pcs',
      system_qty      NUMERIC(14,3) NOT NULL DEFAULT 0,
      physical_qty    NUMERIC(14,3) NOT NULL DEFAULT 0,
      variance        NUMERIC(14,3) GENERATED ALWAYS AS (physical_qty - system_qty) STORED,
      unit_cost       NUMERIC(18,2) NOT NULL DEFAULT 0,
      variance_cost   NUMERIC(18,2) GENERATED ALWAYS AS ((physical_qty - system_qty) * unit_cost) STORED,
      sort_order      INT           NOT NULL DEFAULT 0
    );

    -- RLS
    ALTER TABLE stock_locations       ENABLE ROW LEVEL SECURITY;
    ALTER TABLE stock_movements       ENABLE ROW LEVEL SECURITY;
    ALTER TABLE stock_adjustments     ENABLE ROW LEVEL SECURITY;
    ALTER TABLE stock_adjustment_items ENABLE ROW LEVEL SECURITY;

    CREATE POLICY rls_stock_loc  ON stock_locations   USING (tenant_id = NULLIF(current_setting('app.current_tenant',TRUE),'')::INT);
    CREATE POLICY rls_stock_mov  ON stock_movements   USING (tenant_id = NULLIF(current_setting('app.current_tenant',TRUE),'')::INT);
    CREATE POLICY rls_stock_adj  ON stock_adjustments USING (tenant_id = NULLIF(current_setting('app.current_tenant',TRUE),'')::INT);
    CREATE POLICY rls_stock_adj_items ON stock_adjustment_items USING (
      adj_id IN (SELECT id FROM stock_adjustments
                 WHERE tenant_id = NULLIF(current_setting('app.current_tenant',TRUE),'')::INT)
    );
  `)
}

export async function down(client: pg.PoolClient) {
  await client.query(`
    DROP TABLE IF EXISTS stock_adjustment_items CASCADE;
    DROP TABLE IF EXISTS stock_adjustments      CASCADE;
    DROP TABLE IF EXISTS stock_movements        CASCADE;
    DROP TABLE IF EXISTS stock_locations        CASCADE;
  `)
}
