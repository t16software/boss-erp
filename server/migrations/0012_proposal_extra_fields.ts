/**
 * Migration 0012 — Add extended fields to proposals table
 * Adds: email, subject, intro_text, terms, items (JSONB) columns
 */
import type pg from 'pg'

export async function up(client: pg.PoolClient) {
  await client.query(`
    ALTER TABLE proposals
      ADD COLUMN IF NOT EXISTS email       VARCHAR(120) NOT NULL DEFAULT '',
      ADD COLUMN IF NOT EXISTS subject     VARCHAR(200) NOT NULL DEFAULT '',
      ADD COLUMN IF NOT EXISTS intro_text  TEXT         NOT NULL DEFAULT '',
      ADD COLUMN IF NOT EXISTS terms       TEXT         NOT NULL DEFAULT '',
      ADD COLUMN IF NOT EXISTS items       JSONB        NOT NULL DEFAULT '[]'::jsonb
  `)
}

export async function down(client: pg.PoolClient) {
  await client.query(`
    ALTER TABLE proposals
      DROP COLUMN IF EXISTS email,
      DROP COLUMN IF EXISTS subject,
      DROP COLUMN IF EXISTS intro_text,
      DROP COLUMN IF EXISTS terms,
      DROP COLUMN IF EXISTS items
  `)
}
