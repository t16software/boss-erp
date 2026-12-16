/**
 * Migration 0089 — POS → Config settings (checkout, register, receipt, shift) on pos_config.
 * '{}' = every setting at its default — see server/lib/posSettings.ts.
 */
import type pg from 'pg'

export async function up(client: pg.PoolClient) {
  await client.query(`ALTER TABLE pos_config ADD COLUMN IF NOT EXISTS settings JSONB NOT NULL DEFAULT '{}'::jsonb`)
}

export async function down(client: pg.PoolClient) {
  await client.query('ALTER TABLE pos_config DROP COLUMN IF EXISTS settings')
}
