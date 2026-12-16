/**
 * Migration 0087 — number series per organisation (Business Control → Number Series):
 * { <series key>: { prefix, digits, start } } — see server/lib/numberSeries.ts. Empty = every
 * series keeps the app's original format.
 */
import type pg from 'pg'

export async function up(client: pg.PoolClient) {
  await client.query(`ALTER TABLE system_config ADD COLUMN IF NOT EXISTS number_series JSONB NOT NULL DEFAULT '{}'::jsonb`)
}

export async function down(client: pg.PoolClient) {
  await client.query('ALTER TABLE system_config DROP COLUMN IF EXISTS number_series')
}
