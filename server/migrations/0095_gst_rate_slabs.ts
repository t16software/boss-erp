/**
 * Migration 0095 — system_config.gst_rates: the organisation's GST rate slabs (GST → Rate Slabs),
 * offered on product create / edit. They were only kept in the browser until now (PUT /api/config
 * didn't store them), so they were lost on reload. NULL = the standard slabs (0, 5, 12, 18, 28 %).
 */
import type pg from 'pg'

export async function up(client: pg.PoolClient) {
  await client.query('ALTER TABLE system_config ADD COLUMN IF NOT EXISTS gst_rates JSONB')
}

export async function down(client: pg.PoolClient) {
  await client.query('ALTER TABLE system_config DROP COLUMN IF EXISTS gst_rates')
}
