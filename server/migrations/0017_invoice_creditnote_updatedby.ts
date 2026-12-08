/**
 * Migration 0017 — Add updated_by to sales_invoices and credit_notes
 */
import type pg from 'pg'

export async function up(client: pg.PoolClient) {
  await client.query(`
    ALTER TABLE sales_invoices
      ADD COLUMN IF NOT EXISTS updated_by TEXT NOT NULL DEFAULT '';

    ALTER TABLE credit_notes
      ADD COLUMN IF NOT EXISTS updated_by TEXT NOT NULL DEFAULT '';
  `)
}

export async function down(client: pg.PoolClient) {
  await client.query(`
    ALTER TABLE sales_invoices DROP COLUMN IF EXISTS updated_by;
    ALTER TABLE credit_notes   DROP COLUMN IF EXISTS updated_by;
  `)
}
