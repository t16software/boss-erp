/**
 * Migration 0078 — Recoverable delete for master data.
 *
 * Vendors, vendor groups, customer groups and product categories get `deleted_at`
 * (soft delete + "Show Deleted" / Restore in the UI, like customers and products).
 *
 * The UNIQUE (tenant_id, name|code) constraints on these tables, and on customers and
 * products, become partial unique indexes over live rows only — so a deleted record's
 * name or code can be used again.
 */
import type pg from 'pg'

const NEW_SOFT_DELETE = ['vendors', 'vendor_groups', 'customer_groups', 'product_categories']

const UNIQUES: [table: string, column: string][] = [
  ['customers', 'code'],
  ['products', 'code'],
  ['vendors', 'code'],
  ['customer_groups', 'name'],
  ['vendor_groups', 'name'],
  ['product_categories', 'name'],
]

export async function up(client: pg.PoolClient) {
  for (const t of NEW_SOFT_DELETE) {
    await client.query(`ALTER TABLE ${t} ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMP`)
  }
  for (const [t, c] of UNIQUES) {
    await client.query(`ALTER TABLE ${t} DROP CONSTRAINT IF EXISTS ${t}_tenant_id_${c}_key`)
    await client.query(`CREATE UNIQUE INDEX IF NOT EXISTS ux_${t}_tenant_${c}_live ON ${t}(tenant_id, ${c}) WHERE deleted_at IS NULL`)
  }
}

export async function down(client: pg.PoolClient) {
  for (const [t, c] of UNIQUES) {
    await client.query(`DROP INDEX IF EXISTS ux_${t}_tenant_${c}_live`)
    await client.query(`ALTER TABLE ${t} ADD CONSTRAINT ${t}_tenant_id_${c}_key UNIQUE (tenant_id, ${c})`)
  }
  for (const t of NEW_SOFT_DELETE) {
    await client.query(`ALTER TABLE ${t} DROP COLUMN IF EXISTS deleted_at`)
  }
}
