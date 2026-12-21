/**
 * Migration 0105 — Accounting style (Business Control → Finance & Tax): 'boss' (as built) or 'tally' — the same books
 * shown with Tally's words and groups (Ledgers, Sundry Debtors / Creditors, Duties & Taxes …). Display only.
 */
import type pg from 'pg'

export async function up(client: pg.PoolClient) {
  await client.query(`ALTER TABLE system_config ADD COLUMN IF NOT EXISTS accounting_style VARCHAR(10) NOT NULL DEFAULT 'boss'`)
}

export async function down(client: pg.PoolClient) {
  await client.query('ALTER TABLE system_config DROP COLUMN IF EXISTS accounting_style')
}
