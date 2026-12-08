/**
 * Migration 0029 — GRN: add gst_type + receiver columns
 * gst_type was missing from grns table causing Internal Server Error on create.
 * receiver is a new field to record who received the goods.
 */
import type pg from 'pg'

export async function up(client: pg.PoolClient) {
  await client.query(`
    ALTER TABLE grns
      ADD COLUMN IF NOT EXISTS gst_type VARCHAR(20) NOT NULL DEFAULT 'cgst_sgst',
      ADD COLUMN IF NOT EXISTS receiver VARCHAR(80) NOT NULL DEFAULT '';
  `)
}

export async function down(client: pg.PoolClient) {
  await client.query(`
    ALTER TABLE grns
      DROP COLUMN IF EXISTS gst_type,
      DROP COLUMN IF EXISTS receiver;
  `)
}
