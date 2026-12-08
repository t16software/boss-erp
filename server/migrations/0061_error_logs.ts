/**
 * Migration 0061 — platform error log (master database only)
 *
 * Every server error (5xx, crash, unhandled rejection) and every error reported by a
 * user's browser lands here, whichever organisation it happened in, for the Super Admin's
 * Error Log page. The same problem repeating is one row with an occurrence count
 * (fingerprint), until it is marked resolved — then a new row starts if it comes back.
 *
 * Tenant databases skip this table: errors are platform data, not organisation data.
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
    CREATE TABLE IF NOT EXISTS error_logs (
      id           BIGSERIAL PRIMARY KEY,
      fingerprint  VARCHAR(64)  NOT NULL,
      source       VARCHAR(10)  NOT NULL CHECK (source IN ('server', 'browser')),
      level        VARCHAR(10)  NOT NULL DEFAULT 'error' CHECK (level IN ('error', 'fatal', 'warning')),
      message      TEXT         NOT NULL,
      error_name   VARCHAR(120) NOT NULL DEFAULT '',
      code         VARCHAR(40)  NOT NULL DEFAULT '',
      status       INT,
      method       VARCHAR(10)  NOT NULL DEFAULT '',
      path         VARCHAR(500) NOT NULL DEFAULT '',
      stack        TEXT         NOT NULL DEFAULT '',
      tenant_id    INT,
      user_id      INT,
      user_email   VARCHAR(200) NOT NULL DEFAULT '',
      user_agent   VARCHAR(400) NOT NULL DEFAULT '',
      context      JSONB        NOT NULL DEFAULT '{}'::jsonb,
      occurrences  INT          NOT NULL DEFAULT 1,
      first_seen   TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
      last_seen    TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
      resolved_at  TIMESTAMPTZ,
      resolved_by  VARCHAR(200) NOT NULL DEFAULT '',
      note         VARCHAR(1000) NOT NULL DEFAULT ''
    );
    -- One open row per problem; once resolved, a repeat opens a new row
    CREATE UNIQUE INDEX IF NOT EXISTS uq_error_logs_open ON error_logs (fingerprint) WHERE resolved_at IS NULL;
    CREATE INDEX IF NOT EXISTS idx_error_logs_last_seen ON error_logs (last_seen DESC);
    CREATE INDEX IF NOT EXISTS idx_error_logs_tenant ON error_logs (tenant_id);
  `)
}

export async function down(client: pg.PoolClient) {
  if (!(await isMaster(client))) return
  await client.query('DROP TABLE IF EXISTS error_logs')
}
