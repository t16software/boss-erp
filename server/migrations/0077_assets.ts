/**
 * Asset Management extension (module key "assets") — per organisation database.
 *
 *   asset_categories     default depreciation method / life / rate and the COA account per category
 *   assets               fixed asset register: cost, salvage, method, accumulated depreciation, custodian
 *   asset_dep_runs       one depreciation posting per period (DEP-… voucher)
 *   asset_depreciation   depreciation charged per asset per run (or at disposal)
 *   asset_transfers      branch / location / custodian moves
 *   asset_maintenance    service and repair log with next due date
 *
 * Ledger (lib/assets.ts): CAP-… Dr Fixed Asset / Cr paid-from account on purchase,
 * DEP-… Dr Depreciation / Cr Accumulated Depreciation per run, DSP-… on sale or write-off.
 */
import type pg from 'pg'

export async function up(client: pg.PoolClient) {
  await client.query(`
    CREATE TABLE IF NOT EXISTS asset_categories (
      id                  SERIAL PRIMARY KEY,
      tenant_id           INT           NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      name                VARCHAR(80)   NOT NULL,
      method              VARCHAR(4)    NOT NULL DEFAULT 'SLM' CHECK (method IN ('SLM','WDV','NONE')),
      useful_life_months  INT           NOT NULL DEFAULT 60 CHECK (useful_life_months >= 0),
      wdv_rate_pct        NUMERIC(6,2)  NOT NULL DEFAULT 0,
      salvage_pct         NUMERIC(6,2)  NOT NULL DEFAULT 5,
      asset_coa_code      VARCHAR(20)   NOT NULL DEFAULT '',
      active              BOOLEAN       NOT NULL DEFAULT TRUE,
      UNIQUE (tenant_id, name)
    );

    CREATE TABLE IF NOT EXISTS assets (
      id                    SERIAL PRIMARY KEY,
      tenant_id             INT           NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      asset_code            VARCHAR(30)   NOT NULL,
      name                  VARCHAR(160)  NOT NULL,
      category_id           INT           NOT NULL REFERENCES asset_categories(id),
      serial_no             VARCHAR(80)   NOT NULL DEFAULT '',
      make_model            VARCHAR(120)  NOT NULL DEFAULT '',
      branch_code           VARCHAR(20)   NOT NULL DEFAULT '',
      location              VARCHAR(120)  NOT NULL DEFAULT '',
      custodian_id          INT REFERENCES employees(id) ON DELETE SET NULL,
      vendor_name           VARCHAR(160)  NOT NULL DEFAULT '',
      invoice_no            VARCHAR(60)   NOT NULL DEFAULT '',
      purchase_date         DATE          NOT NULL,
      in_use_date           DATE          NOT NULL,
      cost                  NUMERIC(16,2) NOT NULL CHECK (cost >= 0),
      salvage_value         NUMERIC(16,2) NOT NULL DEFAULT 0 CHECK (salvage_value >= 0),
      method                VARCHAR(4)    NOT NULL DEFAULT 'SLM' CHECK (method IN ('SLM','WDV','NONE')),
      useful_life_months    INT           NOT NULL DEFAULT 60,
      wdv_rate_pct          NUMERIC(6,2)  NOT NULL DEFAULT 0,
      opening_dep           NUMERIC(16,2) NOT NULL DEFAULT 0,  -- depreciation charged before this system
      accum_dep             NUMERIC(16,2) NOT NULL DEFAULT 0,  -- opening + everything charged here
      depreciated_upto      DATE,                              -- last day depreciation covers
      asset_coa_code        VARCHAR(20)   NOT NULL DEFAULT '',
      purchase_voucher      VARCHAR(40)   NOT NULL DEFAULT '',
      status                VARCHAR(20)   NOT NULL DEFAULT 'Active'
                            CHECK (status IN ('Active','In Maintenance','Idle','Disposed','Written Off')),
      warranty_until        DATE,
      amc_until             DATE,
      insurance_until       DATE,
      disposal_date         DATE,
      disposal_amount       NUMERIC(16,2),
      disposal_gain         NUMERIC(16,2),
      disposal_voucher      VARCHAR(40)   NOT NULL DEFAULT '',
      disposal_notes        TEXT          NOT NULL DEFAULT '',
      notes                 TEXT          NOT NULL DEFAULT '',
      created_by            VARCHAR(120)  NOT NULL DEFAULT '',
      created_at            TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
      updated_at            TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
      UNIQUE (tenant_id, asset_code),
      CHECK (accum_dep >= 0 AND accum_dep <= cost)
    );
    CREATE INDEX IF NOT EXISTS idx_assets_tenant ON assets (tenant_id, status);

    CREATE TABLE IF NOT EXISTS asset_dep_runs (
      id           SERIAL PRIMARY KEY,
      tenant_id    INT           NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      run_no       VARCHAR(30)   NOT NULL,
      period_to    DATE          NOT NULL,
      total        NUMERIC(16,2) NOT NULL DEFAULT 0,
      asset_count  INT           NOT NULL DEFAULT 0,
      voucher_no   VARCHAR(40)   NOT NULL DEFAULT '',
      status       VARCHAR(10)   NOT NULL DEFAULT 'Posted' CHECK (status IN ('Posted','Reversed')),
      created_by   VARCHAR(120)  NOT NULL DEFAULT '',
      created_at   TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
      UNIQUE (tenant_id, run_no)
    );

    CREATE TABLE IF NOT EXISTS asset_depreciation (
      id            SERIAL PRIMARY KEY,
      tenant_id     INT           NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      asset_id      INT           NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
      run_id        INT REFERENCES asset_dep_runs(id) ON DELETE SET NULL,  -- null: charged at disposal
      period_from   DATE          NOT NULL,
      period_to     DATE          NOT NULL,
      prev_upto     DATE,
      opening_value NUMERIC(16,2) NOT NULL,
      amount        NUMERIC(16,2) NOT NULL,
      closing_value NUMERIC(16,2) NOT NULL,
      voucher_no    VARCHAR(40)   NOT NULL DEFAULT ''
    );
    CREATE INDEX IF NOT EXISTS idx_asset_dep_asset ON asset_depreciation (asset_id, period_to);
    CREATE INDEX IF NOT EXISTS idx_asset_dep_run ON asset_depreciation (run_id);

    CREATE TABLE IF NOT EXISTS asset_transfers (
      id               SERIAL PRIMARY KEY,
      tenant_id        INT           NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      asset_id         INT           NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
      date             DATE          NOT NULL,
      from_branch      VARCHAR(20)   NOT NULL DEFAULT '',
      to_branch        VARCHAR(20)   NOT NULL DEFAULT '',
      from_location    VARCHAR(120)  NOT NULL DEFAULT '',
      to_location      VARCHAR(120)  NOT NULL DEFAULT '',
      from_custodian   VARCHAR(120)  NOT NULL DEFAULT '',
      to_custodian     VARCHAR(120)  NOT NULL DEFAULT '',
      reason           VARCHAR(300)  NOT NULL DEFAULT '',
      created_by       VARCHAR(120)  NOT NULL DEFAULT '',
      created_at       TIMESTAMPTZ   NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_asset_transfers ON asset_transfers (asset_id, date);

    CREATE TABLE IF NOT EXISTS asset_maintenance (
      id               SERIAL PRIMARY KEY,
      tenant_id        INT           NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      asset_id         INT           NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
      date             DATE          NOT NULL,
      kind             VARCHAR(20)   NOT NULL DEFAULT 'Preventive'
                       CHECK (kind IN ('Preventive','Breakdown','AMC Visit','Inspection','Upgrade')),
      description      VARCHAR(500)  NOT NULL DEFAULT '',
      vendor_name      VARCHAR(160)  NOT NULL DEFAULT '',
      cost             NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (cost >= 0),
      downtime_hours   NUMERIC(8,2)  NOT NULL DEFAULT 0,
      status           VARCHAR(10)   NOT NULL DEFAULT 'Done' CHECK (status IN ('Open','Done')),
      next_due         DATE,
      created_by       VARCHAR(120)  NOT NULL DEFAULT '',
      created_at       TIMESTAMPTZ   NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_asset_maint ON asset_maintenance (asset_id, date);
  `)
}

export async function down(client: pg.PoolClient) {
  await client.query(`
    DROP TABLE IF EXISTS asset_maintenance;
    DROP TABLE IF EXISTS asset_transfers;
    DROP TABLE IF EXISTS asset_depreciation;
    DROP TABLE IF EXISTS asset_dep_runs;
    DROP TABLE IF EXISTS assets;
    DROP TABLE IF EXISTS asset_categories;
  `)
}
