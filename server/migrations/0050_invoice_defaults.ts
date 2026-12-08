/**
 * Migration 0050 — Per-tenant invoice defaults (Settings → Invoice)
 * Prefix, due days, GST type / rate, unit, place of supply, notes, terms, bank details.
 */
import type pg from 'pg'

export async function up(client: pg.PoolClient) {
  await client.query(`
    ALTER TABLE system_config
      ADD COLUMN IF NOT EXISTS invoice_defaults JSONB NOT NULL DEFAULT '{}'::jsonb
  `)
}

export async function down(client: pg.PoolClient) {
  await client.query('ALTER TABLE system_config DROP COLUMN IF EXISTS invoice_defaults')
}
