/**
 * Migration 0016 — Invoice line-items + addresses; Credit Note line-items
 * - sales_invoices: add items (JSONB), bill_to (TEXT), ship_to (TEXT)
 * - credit_notes:   add items (JSONB)
 */
import type pg from 'pg'

export async function up(client: pg.PoolClient) {
  await client.query(`
    ALTER TABLE sales_invoices
      ADD COLUMN IF NOT EXISTS items   JSONB NOT NULL DEFAULT '[]'::jsonb,
      ADD COLUMN IF NOT EXISTS bill_to TEXT  NOT NULL DEFAULT '',
      ADD COLUMN IF NOT EXISTS ship_to TEXT  NOT NULL DEFAULT '';

    ALTER TABLE credit_notes
      ADD COLUMN IF NOT EXISTS items   JSONB NOT NULL DEFAULT '[]'::jsonb;
  `)
}

export async function down(client: pg.PoolClient) {
  await client.query(`
    ALTER TABLE sales_invoices
      DROP COLUMN IF EXISTS items,
      DROP COLUMN IF EXISTS bill_to,
      DROP COLUMN IF EXISTS ship_to;

    ALTER TABLE credit_notes
      DROP COLUMN IF EXISTS items;
  `)
}
