/**
 * Migration 0115 — "Delete all business data" requests (Tenant Management → Controls, lib/dataWipe.ts).
 * Master DB only: one row per request the Super Admin starts — who asked, where the email code went (the
 * business email), its hash, tries, and what was deleted. It stays as the record of the wipe after the
 * organisation's own data (and its activity log) is gone. The platform side is the delete key (DATA_WIPE_KEY in
 * the server's .env), never stored here: platform_email reads "(delete key)" and platform_code_hash is empty.
 */
import type pg from 'pg'
import { MASTER_DB_NAME } from '../db.js'

async function isMaster(client: pg.PoolClient) {
  const { rows: [r] } = await client.query<{ db: string }>('SELECT current_database() AS db')
  return r.db === MASTER_DB_NAME
}

export async function up(client: pg.PoolClient) {
  if (!(await isMaster(client))) return
  await client.query(`
    CREATE TABLE IF NOT EXISTS data_wipes (
      id                  SERIAL PRIMARY KEY,
      tenant_id           INT          NOT NULL,
      token               VARCHAR(64)  NOT NULL UNIQUE,
      requested_by_id     INT,
      requested_by        VARCHAR(200) NOT NULL DEFAULT '',
      platform_email      VARCHAR(200) NOT NULL,
      business_email      VARCHAR(200) NOT NULL,
      platform_code_hash  VARCHAR(64)  NOT NULL,
      business_code_hash  VARCHAR(64)  NOT NULL,
      expires_at          TIMESTAMPTZ  NOT NULL,
      attempts            INT          NOT NULL DEFAULT 0,
      status              VARCHAR(20)  NOT NULL DEFAULT 'Pending',
      deleted             JSONB,
      error               TEXT,
      created_at          TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
      done_at             TIMESTAMPTZ
    );
    CREATE INDEX IF NOT EXISTS data_wipes_tenant ON data_wipes (tenant_id, created_at DESC);
  `)
}

export async function down(client: pg.PoolClient) {
  if (!(await isMaster(client))) return
  await client.query('DROP TABLE IF EXISTS data_wipes')
}
