/**
 * Manufacturing / MRP extension (module key "mrp") — per organisation database.
 *
 *   work_centres          machines, lines and labour with a cost per hour
 *   boms                  bill of materials for a product (batch size, version, overhead %)
 *   bom_lines             components consumed (with scrap %) and by-products produced
 *   bom_operations        routing: operations per work centre (setup hours + hours per unit)
 *   work_orders           Planned → Released → In Progress → Completed | Cancelled
 *   work_order_materials  materials to issue / issued / returned, with the cost at issue
 *   work_order_ops        job cards: planned vs actual hours per operation
 *
 * Stock moves as 'Production Out' (materials) and 'Production In' (output, by-products, returns).
 * Ledger: WOI-… Dr Work in Progress / Cr Inventory on issue; WOC-… Dr Inventory / Cr WIP and
 * Cr Production Overheads Absorbed on completion (lib/mfg/production.ts).
 */
import type pg from 'pg'

export async function up(client: pg.PoolClient) {
  await client.query(`
    CREATE TABLE IF NOT EXISTS work_centres (
      id               SERIAL PRIMARY KEY,
      tenant_id        INT          NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      code             VARCHAR(20)  NOT NULL,
      name             VARCHAR(120) NOT NULL,
      kind             VARCHAR(20)  NOT NULL DEFAULT 'Machine' CHECK (kind IN ('Machine','Line','Labour')),
      cost_per_hour    NUMERIC(12,2) NOT NULL DEFAULT 0,
      hours_per_day    NUMERIC(5,2)  NOT NULL DEFAULT 8,
      active           BOOLEAN      NOT NULL DEFAULT TRUE,
      notes            TEXT         NOT NULL DEFAULT '',
      UNIQUE (tenant_id, code)
    );

    CREATE TABLE IF NOT EXISTS boms (
      id             SERIAL PRIMARY KEY,
      tenant_id      INT           NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      bom_no         VARCHAR(30)   NOT NULL,
      product_id     INT           NOT NULL REFERENCES products(id),
      name           VARCHAR(160)  NOT NULL DEFAULT '',
      version        INT           NOT NULL DEFAULT 1,
      output_qty     NUMERIC(14,3) NOT NULL DEFAULT 1 CHECK (output_qty > 0),
      overhead_pct   NUMERIC(6,2)  NOT NULL DEFAULT 0,
      status         VARCHAR(12)   NOT NULL DEFAULT 'Active' CHECK (status IN ('Draft','Active','Archived')),
      is_default     BOOLEAN       NOT NULL DEFAULT TRUE,
      notes          TEXT          NOT NULL DEFAULT '',
      created_at     TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
      updated_at     TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
      UNIQUE (tenant_id, bom_no),
      UNIQUE (tenant_id, product_id, version)
    );
    CREATE INDEX IF NOT EXISTS idx_boms_product ON boms (tenant_id, product_id);

    CREATE TABLE IF NOT EXISTS bom_lines (
      id            SERIAL PRIMARY KEY,
      bom_id        INT           NOT NULL REFERENCES boms(id) ON DELETE CASCADE,
      kind          VARCHAR(10)   NOT NULL DEFAULT 'component' CHECK (kind IN ('component','byproduct')),
      product_id    INT           NOT NULL REFERENCES products(id),
      qty           NUMERIC(14,4) NOT NULL CHECK (qty > 0),
      scrap_pct     NUMERIC(6,2)  NOT NULL DEFAULT 0,
      notes         VARCHAR(200)  NOT NULL DEFAULT '',
      sort_order    INT           NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS idx_bom_lines ON bom_lines (bom_id);

    CREATE TABLE IF NOT EXISTS bom_operations (
      id              SERIAL PRIMARY KEY,
      bom_id          INT           NOT NULL REFERENCES boms(id) ON DELETE CASCADE,
      seq             INT           NOT NULL DEFAULT 10,
      name            VARCHAR(120)  NOT NULL,
      work_centre_id  INT           NOT NULL REFERENCES work_centres(id),
      setup_hours     NUMERIC(8,2)  NOT NULL DEFAULT 0,
      hours_per_unit  NUMERIC(10,4) NOT NULL DEFAULT 0,
      notes           VARCHAR(200)  NOT NULL DEFAULT ''
    );
    CREATE INDEX IF NOT EXISTS idx_bom_ops ON bom_operations (bom_id);

    CREATE TABLE IF NOT EXISTS work_orders (
      id               SERIAL PRIMARY KEY,
      tenant_id        INT           NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      wo_no            VARCHAR(30)   NOT NULL,
      product_id       INT           NOT NULL REFERENCES products(id),
      bom_id           INT           NOT NULL REFERENCES boms(id),
      qty_planned      NUMERIC(14,3) NOT NULL CHECK (qty_planned > 0),
      qty_produced     NUMERIC(14,3) NOT NULL DEFAULT 0,
      qty_rejected     NUMERIC(14,3) NOT NULL DEFAULT 0,
      status           VARCHAR(12)   NOT NULL DEFAULT 'Planned' CHECK (status IN ('Planned','Released','In Progress','Completed','Cancelled')),
      priority         VARCHAR(10)   NOT NULL DEFAULT 'Normal' CHECK (priority IN ('Low','Normal','High','Urgent')),
      planned_start    DATE,
      planned_end      DATE,
      started_at       DATE,
      completed_at     DATE,
      source           VARCHAR(20)   NOT NULL DEFAULT 'Manual',
      reference        VARCHAR(80)   NOT NULL DEFAULT '',
      overhead_pct     NUMERIC(6,2)  NOT NULL DEFAULT 0,
      material_cost    NUMERIC(16,2) NOT NULL DEFAULT 0,
      labour_cost      NUMERIC(16,2) NOT NULL DEFAULT 0,
      overhead_cost    NUMERIC(16,2) NOT NULL DEFAULT 0,
      byproduct_value  NUMERIC(16,2) NOT NULL DEFAULT 0,
      total_cost       NUMERIC(16,2) NOT NULL DEFAULT 0,
      unit_cost        NUMERIC(16,4) NOT NULL DEFAULT 0,
      vouchers         TEXT[]        NOT NULL DEFAULT '{}',
      notes            TEXT          NOT NULL DEFAULT '',
      created_by       VARCHAR(120)  NOT NULL DEFAULT '',
      created_at       TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
      UNIQUE (tenant_id, wo_no)
    );
    CREATE INDEX IF NOT EXISTS idx_work_orders_status ON work_orders (tenant_id, status);

    CREATE TABLE IF NOT EXISTS work_order_materials (
      id             SERIAL PRIMARY KEY,
      work_order_id  INT           NOT NULL REFERENCES work_orders(id) ON DELETE CASCADE,
      kind           VARCHAR(10)   NOT NULL DEFAULT 'component' CHECK (kind IN ('component','byproduct')),
      product_id     INT           NOT NULL REFERENCES products(id),
      qty_required   NUMERIC(14,4) NOT NULL DEFAULT 0,
      qty_issued     NUMERIC(14,4) NOT NULL DEFAULT 0,
      qty_returned   NUMERIC(14,4) NOT NULL DEFAULT 0,
      unit_cost      NUMERIC(16,4) NOT NULL DEFAULT 0,
      sort_order     INT           NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS idx_wo_materials ON work_order_materials (work_order_id);

    CREATE TABLE IF NOT EXISTS work_order_ops (
      id              SERIAL PRIMARY KEY,
      work_order_id   INT           NOT NULL REFERENCES work_orders(id) ON DELETE CASCADE,
      seq             INT           NOT NULL DEFAULT 10,
      name            VARCHAR(120)  NOT NULL,
      work_centre_id  INT           NOT NULL REFERENCES work_centres(id),
      planned_hours   NUMERIC(10,2) NOT NULL DEFAULT 0,
      actual_hours    NUMERIC(10,2),
      cost_per_hour   NUMERIC(12,2) NOT NULL DEFAULT 0,
      status          VARCHAR(12)   NOT NULL DEFAULT 'Pending' CHECK (status IN ('Pending','In Progress','Done')),
      operator        VARCHAR(120)  NOT NULL DEFAULT '',
      started_at      TIMESTAMPTZ,
      done_at         TIMESTAMPTZ
    );
    CREATE INDEX IF NOT EXISTS idx_wo_ops ON work_order_ops (work_order_id);
  `)
}

export async function down(client: pg.PoolClient) {
  await client.query(`
    DROP TABLE IF EXISTS work_order_ops;
    DROP TABLE IF EXISTS work_order_materials;
    DROP TABLE IF EXISTS work_orders;
    DROP TABLE IF EXISTS bom_operations;
    DROP TABLE IF EXISTS bom_lines;
    DROP TABLE IF EXISTS boms;
    DROP TABLE IF EXISTS work_centres;
  `)
}
