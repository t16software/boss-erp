/**
 * Migration 0046 — Add contact fields to tenants for template prefill
 */
import type pg from 'pg'

export async function up(client: pg.PoolClient) {
  await client.query(`
    ALTER TABLE tenants
      ADD COLUMN IF NOT EXISTS address  TEXT         NOT NULL DEFAULT '',
      ADD COLUMN IF NOT EXISTS email    VARCHAR(120) NOT NULL DEFAULT '',
      ADD COLUMN IF NOT EXISTS website  VARCHAR(200) NOT NULL DEFAULT '',
      ADD COLUMN IF NOT EXISTS tagline  VARCHAR(200) NOT NULL DEFAULT '';
  `)
}

export async function down(client: pg.PoolClient) {
  await client.query(`
    ALTER TABLE tenants
      DROP COLUMN IF EXISTS address,
      DROP COLUMN IF EXISTS email,
      DROP COLUMN IF EXISTS website,
      DROP COLUMN IF EXISTS tagline;
  `)
}
