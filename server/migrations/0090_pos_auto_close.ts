/**
 * Migration 0090 — shifts closed by the POS auto-close job (POS → Config → Shift & cash):
 * closed without a cash count, so the closing balance stays empty and this flag says why.
 */
import type pg from 'pg'

export async function up(client: pg.PoolClient) {
  await client.query(`ALTER TABLE pos_cash_sessions ADD COLUMN IF NOT EXISTS auto_closed BOOLEAN NOT NULL DEFAULT FALSE`)
}

export async function down(client: pg.PoolClient) {
  await client.query('ALTER TABLE pos_cash_sessions DROP COLUMN IF EXISTS auto_closed')
}
