/**
 * Migration 0033 — Extended plan limits & tiers
 * Adds per-plan caps for warehouses, products, invoices, documents,
 * extensions, report level, and support level.
 */
import type pg from 'pg'

export async function up(client: pg.PoolClient) {
  await client.query(`
    ALTER TABLE plans
      ADD COLUMN IF NOT EXISTS max_warehouses      INT          NOT NULL DEFAULT 1,
      ADD COLUMN IF NOT EXISTS max_products        INT          NOT NULL DEFAULT -1,
      ADD COLUMN IF NOT EXISTS max_invoices        INT          NOT NULL DEFAULT -1,
      ADD COLUMN IF NOT EXISTS max_customers       INT          NOT NULL DEFAULT -1,
      ADD COLUMN IF NOT EXISTS max_vendors         INT          NOT NULL DEFAULT -1,
      ADD COLUMN IF NOT EXISTS document_storage_mb INT          NOT NULL DEFAULT 0,
      ADD COLUMN IF NOT EXISTS free_extensions     INT          NOT NULL DEFAULT 0,
      ADD COLUMN IF NOT EXISTS report_level        VARCHAR(20)  NOT NULL DEFAULT 'Basic'
                               CHECK (report_level IN ('Basic','Advanced','Custom')),
      ADD COLUMN IF NOT EXISTS support_level       VARCHAR(20)  NOT NULL DEFAULT 'Payable'
                               CHECK (support_level IN ('Payable','Free','Priority'));
  `)
}

export async function down(client: pg.PoolClient) {
  await client.query(`
    ALTER TABLE plans
      DROP COLUMN IF EXISTS max_warehouses,
      DROP COLUMN IF EXISTS max_products,
      DROP COLUMN IF EXISTS max_invoices,
      DROP COLUMN IF EXISTS max_customers,
      DROP COLUMN IF EXISTS max_vendors,
      DROP COLUMN IF EXISTS document_storage_mb,
      DROP COLUMN IF EXISTS free_extensions,
      DROP COLUMN IF EXISTS report_level,
      DROP COLUMN IF EXISTS support_level;
  `)
}
