/**
 * Migration 0012 — Add phone column to tenants
 */
import type pg from 'pg'

export async function up(client: pg.PoolClient) {
  await client.query(`
    ALTER TABLE tenants
      ADD COLUMN IF NOT EXISTS phone VARCHAR(30) NOT NULL DEFAULT '';
  `)
}

export async function down(client: pg.PoolClient) {
  await client.query(`
    ALTER TABLE tenants DROP COLUMN IF EXISTS phone;
  `)
}
