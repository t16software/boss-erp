/**
 * Migration 0040 — Translation overrides per tenant per language
 * Stores customised i18next flat JSON for each locale (en / ta / hi / ar).
 */
import type pg from 'pg'

export async function up(client: pg.PoolClient) {
  await client.query(`
    CREATE TABLE IF NOT EXISTS locale_translations (
      id         SERIAL PRIMARY KEY,
      tenant_id  INTEGER      NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      language   VARCHAR(10)  NOT NULL,           -- 'en' | 'ta' | 'hi' | 'ar'
      data       JSONB        NOT NULL DEFAULT '{}',
      updated_at TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
      UNIQUE (tenant_id, language)
    )
  `)
}

export async function down(client: pg.PoolClient) {
  await client.query(`DROP TABLE IF EXISTS locale_translations`)
}
