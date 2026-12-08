/**
 * Migration 0015 — Sales Invoice audit field
 * - sales_invoices: add updated_by (VARCHAR)
 */
import type pg from 'pg'

export async function up(client: pg.PoolClient) {
  await client.query(`
    ALTER TABLE sales_invoices
      ADD COLUMN IF NOT EXISTS updated_by VARCHAR(80) NOT NULL DEFAULT ''
  `)
}

export async function down(client: pg.PoolClient) {
  await client.query(`
    ALTER TABLE sales_invoices
      DROP COLUMN IF EXISTS updated_by
  `)
}
