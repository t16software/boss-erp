/**
 * Migration 0013 — Extended columns for packing_lists, delivery_vouchers, sales_invoices
 * - packing_lists: add so_ref, from_location_id, delivery_address, carrier, tracking_no,
 *                  items (JSONB), packing_notes, total_packed_qty, total_weight_kg
 * - delivery_vouchers: add amount (for generic doc compatibility)
 * - sales_invoices: set DEFAULT CURRENT_DATE on due_date (was NOT NULL with no default)
 */
import type pg from 'pg'

export async function up(client: pg.PoolClient) {
  await client.query(`
    ALTER TABLE packing_lists
      ADD COLUMN IF NOT EXISTS so_ref            VARCHAR(40)   NOT NULL DEFAULT '',
      ADD COLUMN IF NOT EXISTS from_location_id  INT           REFERENCES stock_locations(id),
      ADD COLUMN IF NOT EXISTS delivery_address  TEXT          NOT NULL DEFAULT '',
      ADD COLUMN IF NOT EXISTS carrier           VARCHAR(80)   NOT NULL DEFAULT '',
      ADD COLUMN IF NOT EXISTS tracking_no       VARCHAR(80)   NOT NULL DEFAULT '',
      ADD COLUMN IF NOT EXISTS items             JSONB         NOT NULL DEFAULT '[]'::jsonb,
      ADD COLUMN IF NOT EXISTS packing_notes     TEXT          NOT NULL DEFAULT '',
      ADD COLUMN IF NOT EXISTS total_packed_qty  NUMERIC(14,3) NOT NULL DEFAULT 0,
      ADD COLUMN IF NOT EXISTS total_weight_kg   NUMERIC(10,3) NOT NULL DEFAULT 0
  `)

  await client.query(`
    ALTER TABLE delivery_vouchers
      ADD COLUMN IF NOT EXISTS amount NUMERIC(18,2) NOT NULL DEFAULT 0
  `)

  await client.query(`
    ALTER TABLE sales_invoices
      ALTER COLUMN due_date SET DEFAULT CURRENT_DATE
  `)
}

export async function down(client: pg.PoolClient) {
  await client.query(`
    ALTER TABLE packing_lists
      DROP COLUMN IF EXISTS so_ref,
      DROP COLUMN IF EXISTS from_location_id,
      DROP COLUMN IF EXISTS delivery_address,
      DROP COLUMN IF EXISTS carrier,
      DROP COLUMN IF EXISTS tracking_no,
      DROP COLUMN IF EXISTS items,
      DROP COLUMN IF EXISTS packing_notes,
      DROP COLUMN IF EXISTS total_packed_qty,
      DROP COLUMN IF EXISTS total_weight_kg
  `)
  await client.query(`
    ALTER TABLE delivery_vouchers DROP COLUMN IF EXISTS amount
  `)
  await client.query(`
    ALTER TABLE sales_invoices ALTER COLUMN due_date DROP DEFAULT
  `)
}
