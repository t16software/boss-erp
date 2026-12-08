/**
 * Migration 0028 — Purchase Flow: add tax_mode column to all 6 purchase flow tables
 */
import type pg from 'pg'

export async function up(client: pg.PoolClient) {
  await client.query(`
    ALTER TABLE purchase_requests
      ADD COLUMN IF NOT EXISTS tax_mode VARCHAR(20) NOT NULL DEFAULT 'exclusive';

    ALTER TABLE purchase_quotations
      ADD COLUMN IF NOT EXISTS tax_mode VARCHAR(20) NOT NULL DEFAULT 'exclusive';

    ALTER TABLE purchase_flow_orders
      ADD COLUMN IF NOT EXISTS tax_mode VARCHAR(20) NOT NULL DEFAULT 'exclusive';

    ALTER TABLE grns
      ADD COLUMN IF NOT EXISTS tax_mode VARCHAR(20) NOT NULL DEFAULT 'exclusive';

    ALTER TABLE purchase_invoices
      ADD COLUMN IF NOT EXISTS tax_mode VARCHAR(20) NOT NULL DEFAULT 'exclusive';

    ALTER TABLE debit_notes
      ADD COLUMN IF NOT EXISTS tax_mode VARCHAR(20) NOT NULL DEFAULT 'exclusive';
  `)
}

export async function down(client: pg.PoolClient) {
  await client.query(`
    ALTER TABLE purchase_requests   DROP COLUMN IF EXISTS tax_mode;
    ALTER TABLE purchase_quotations DROP COLUMN IF EXISTS tax_mode;
    ALTER TABLE purchase_flow_orders DROP COLUMN IF EXISTS tax_mode;
    ALTER TABLE grns                DROP COLUMN IF EXISTS tax_mode;
    ALTER TABLE purchase_invoices   DROP COLUMN IF EXISTS tax_mode;
    ALTER TABLE debit_notes         DROP COLUMN IF EXISTS tax_mode;
  `)
}
