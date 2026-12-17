/**
 * Migration 0091 — whether a credit / debit note moves goods:
 *   credit_notes.restock       goods came back from the customer → 'Sales Return' stock in (+ COGS reversed)
 *   debit_notes.return_stock   goods went back to the vendor     → 'Purchase Return' stock out
 * Off for a price-only note (rate difference, discount). Existing credit notes never moved stock and
 * existing debit notes always did, so the defaults keep what is already booked unchanged.
 */
import type pg from 'pg'

export async function up(client: pg.PoolClient) {
  await client.query('ALTER TABLE credit_notes ADD COLUMN IF NOT EXISTS restock BOOLEAN NOT NULL DEFAULT FALSE')
  await client.query('ALTER TABLE debit_notes ADD COLUMN IF NOT EXISTS return_stock BOOLEAN NOT NULL DEFAULT TRUE')
}

export async function down(client: pg.PoolClient) {
  await client.query('ALTER TABLE credit_notes DROP COLUMN IF EXISTS restock')
  await client.query('ALTER TABLE debit_notes DROP COLUMN IF EXISTS return_stock')
}
