/**
 * Migration 0102 — GSTIN lookup (fill a customer's name and address from their GST number) — master DB only.
 *   platform_settings    platform-wide settings by key (here 'gstLookup': the Sandbox.co.in key, secret sealed)
 *   gstin_lookup_cache   one row per GSTIN looked up: the taxpayer details, kept 30 days (saves paid calls)
 *   gstin_lookup_log     each lookup: which organisation, from the provider or the cache — the platform's usage
 */
import type pg from 'pg'
import { MASTER_DB_NAME } from '../db.js'

async function isMaster(client: pg.PoolClient) {
  const { rows: [r] } = await client.query('SELECT current_database() AS db')
  return r.db === MASTER_DB_NAME
}

export async function up(client: pg.PoolClient) {
  if (!(await isMaster(client))) return
  await client.query(`
    CREATE TABLE IF NOT EXISTS platform_settings (
      key         VARCHAR(60) PRIMARY KEY,
      value       JSONB NOT NULL DEFAULT '{}'::jsonb,
      updated_by  VARCHAR(160) NOT NULL DEFAULT '',
      updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`)
  await client.query(`
    CREATE TABLE IF NOT EXISTS gstin_lookup_cache (
      gstin       VARCHAR(15) PRIMARY KEY,
      data        JSONB NOT NULL,
      fetched_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`)
  await client.query(`
    CREATE TABLE IF NOT EXISTS gstin_lookup_log (
      id          BIGSERIAL PRIMARY KEY,
      tenant_id   INTEGER NOT NULL,
      gstin       VARCHAR(15) NOT NULL,
      source      VARCHAR(10) NOT NULL,          -- 'api' | 'cache'
      ok          BOOLEAN NOT NULL,
      error       VARCHAR(300) NOT NULL DEFAULT '',
      created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`)
  await client.query('CREATE INDEX IF NOT EXISTS gstin_lookup_log_tenant_at ON gstin_lookup_log (tenant_id, created_at DESC)')
}

export async function down(client: pg.PoolClient) {
  if (!(await isMaster(client))) return
  await client.query('DROP TABLE IF EXISTS gstin_lookup_log')
  await client.query('DROP TABLE IF EXISTS gstin_lookup_cache')
  await client.query(`DELETE FROM platform_settings WHERE key = 'gstLookup'`)
}
