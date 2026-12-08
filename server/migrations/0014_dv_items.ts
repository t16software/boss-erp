/**
 * Migration 0014 — Delivery Voucher items & audit fields
 * - delivery_vouchers: add items (JSONB), updated_by (VARCHAR)
 */
import type pg from 'pg'

export async function up(client: pg.PoolClient) {
  await client.query(`
    ALTER TABLE delivery_vouchers
      ADD COLUMN IF NOT EXISTS items      JSONB        NOT NULL DEFAULT '[]'::jsonb,
      ADD COLUMN IF NOT EXISTS updated_by VARCHAR(80)  NOT NULL DEFAULT ''
  `)
}

export async function down(client: pg.PoolClient) {
  await client.query(`
    ALTER TABLE delivery_vouchers
      DROP COLUMN IF EXISTS items,
      DROP COLUMN IF EXISTS updated_by
  `)
}
