/**
 * Migration 0051 — Per-tenant saved letter templates (Create Letter → "Save as template").
 * The built-in templates live in the client; this column holds the organisation's own.
 */
import type pg from 'pg'

export async function up(client: pg.PoolClient) {
  await client.query(`
    ALTER TABLE system_config
      ADD COLUMN IF NOT EXISTS letter_templates JSONB NOT NULL DEFAULT '[]'::jsonb
  `)
}

export async function down(client: pg.PoolClient) {
  await client.query('ALTER TABLE system_config DROP COLUMN IF EXISTS letter_templates')
}
