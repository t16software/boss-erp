/**
 * Migration 0109 — Whole-rupee prices (Business Control → Finance & Tax): when on, prices are whole rupees —
 * product purchase / selling prices and the unit price on sales, purchase and POS lines are rounded when saved
 * (lib/wholeRupee.ts), and the price boxes on screen round as you leave them. Off by default.
 */
import type pg from 'pg'

export async function up(client: pg.PoolClient) {
  await client.query(`ALTER TABLE system_config ADD COLUMN IF NOT EXISTS whole_rupee_prices BOOLEAN NOT NULL DEFAULT FALSE`)
}

export async function down(client: pg.PoolClient) {
  await client.query('ALTER TABLE system_config DROP COLUMN IF EXISTS whole_rupee_prices')
}
