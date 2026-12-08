/**
 * Migration 0018 — Credit Note totals columns
 * Adds subtotal, total_discount, total_tax to credit_notes
 */
import type pg from 'pg'

export async function up(client: pg.PoolClient) {
  await client.query(`
    ALTER TABLE credit_notes
      ADD COLUMN IF NOT EXISTS subtotal       NUMERIC(14,2) NOT NULL DEFAULT 0,
      ADD COLUMN IF NOT EXISTS total_discount NUMERIC(14,2) NOT NULL DEFAULT 0,
      ADD COLUMN IF NOT EXISTS total_tax      NUMERIC(14,2) NOT NULL DEFAULT 0;
  `)
}

export async function down(client: pg.PoolClient) {
  await client.query(`
    ALTER TABLE credit_notes
      DROP COLUMN IF EXISTS subtotal,
      DROP COLUMN IF EXISTS total_discount,
      DROP COLUMN IF EXISTS total_tax;
  `)
}
