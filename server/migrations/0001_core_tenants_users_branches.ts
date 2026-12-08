/**
 * Migration 0001 — Core: tenants, users, branches, system_config
 */
import type pg from 'pg'

export async function up(client: pg.PoolClient) {
  await client.query(`
    -- ── Tenants ──────────────────────────────────────────────────────────────
    CREATE TABLE IF NOT EXISTS tenants (
      id           SERIAL PRIMARY KEY,
      code         VARCHAR(20)  NOT NULL UNIQUE,
      name         VARCHAR(120) NOT NULL,
      currency     VARCHAR(10)  NOT NULL DEFAULT 'INR',
      timezone     VARCHAR(60)  NOT NULL DEFAULT 'Asia/Kolkata',
      gst_no       VARCHAR(20)  NOT NULL DEFAULT '',
      status       VARCHAR(20)  NOT NULL DEFAULT 'Active' CHECK (status IN ('Active','Suspended')),
      theme        JSONB,
      created_at   TIMESTAMPTZ  NOT NULL DEFAULT NOW()
    );

    -- ── Roles & Users ─────────────────────────────────────────────────────────
    CREATE TABLE IF NOT EXISTS app_users (
      id           SERIAL PRIMARY KEY,
      tenant_id    INT          NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      name         VARCHAR(120) NOT NULL,
      email        VARCHAR(120) NOT NULL UNIQUE,
      password_hash TEXT        NOT NULL DEFAULT '',
      role         VARCHAR(40)  NOT NULL
                   CHECK (role IN ('Super Admin','Admin','Finance Manager','Branch Accountant','Auditor')),
      status       VARCHAR(20)  NOT NULL DEFAULT 'Active' CHECK (status IN ('Active','Inactive')),
      last_login   TIMESTAMPTZ,
      created_at   TIMESTAMPTZ  NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_users_tenant ON app_users(tenant_id);

    -- ── Branches ──────────────────────────────────────────────────────────────
    CREATE TABLE IF NOT EXISTS branches (
      id           SERIAL PRIMARY KEY,
      tenant_id    INT          NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      code         VARCHAR(20)  NOT NULL,
      name         VARCHAR(120) NOT NULL,
      currency     VARCHAR(10)  NOT NULL DEFAULT 'INR',
      status       VARCHAR(20)  NOT NULL DEFAULT 'Active' CHECK (status IN ('Active','Inactive')),
      UNIQUE (tenant_id, code)
    );
    CREATE INDEX IF NOT EXISTS idx_branches_tenant ON branches(tenant_id);

    -- ── System Config ─────────────────────────────────────────────────────────
    CREATE TABLE IF NOT EXISTS system_config (
      tenant_id          INT         PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
      fiscal_year        VARCHAR(20) NOT NULL DEFAULT '2025-26',
      base_currency      VARCHAR(10) NOT NULL DEFAULT 'INR',
      timezone           VARCHAR(60) NOT NULL DEFAULT 'Asia/Kolkata',
      gst_enabled        BOOLEAN     NOT NULL DEFAULT TRUE,
      posting_lock_date  DATE,
      back_dated_entries BOOLEAN     NOT NULL DEFAULT FALSE,
      accounting_method  VARCHAR(20) NOT NULL DEFAULT 'Accrual'
                         CHECK (accounting_method IN ('Cash','Accrual')),
      theme              JSONB,
      updated_at         TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    -- ── Feature Flags ─────────────────────────────────────────────────────────
    CREATE TABLE IF NOT EXISTS feature_flags (
      id         SERIAL PRIMARY KEY,
      tenant_id  INT         NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      key        VARCHAR(60) NOT NULL,
      label      VARCHAR(120),
      enabled    BOOLEAN     NOT NULL DEFAULT TRUE,
      locked     BOOLEAN     NOT NULL DEFAULT FALSE,
      UNIQUE (tenant_id, key)
    );

    -- ── Row Level Security ────────────────────────────────────────────────────
    ALTER TABLE app_users    ENABLE ROW LEVEL SECURITY;
    ALTER TABLE branches     ENABLE ROW LEVEL SECURITY;
    ALTER TABLE system_config ENABLE ROW LEVEL SECURITY;
    ALTER TABLE feature_flags ENABLE ROW LEVEL SECURITY;

    CREATE POLICY tenant_isolation_users ON app_users
      USING (tenant_id = NULLIF(current_setting('app.current_tenant', TRUE), '')::INT);
    CREATE POLICY tenant_isolation_branches ON branches
      USING (tenant_id = NULLIF(current_setting('app.current_tenant', TRUE), '')::INT);
    CREATE POLICY tenant_isolation_config ON system_config
      USING (tenant_id = NULLIF(current_setting('app.current_tenant', TRUE), '')::INT);
    CREATE POLICY tenant_isolation_flags ON feature_flags
      USING (tenant_id = NULLIF(current_setting('app.current_tenant', TRUE), '')::INT);
  `)
}

export async function down(client: pg.PoolClient) {
  await client.query(`
    DROP TABLE IF EXISTS feature_flags   CASCADE;
    DROP TABLE IF EXISTS system_config   CASCADE;
    DROP TABLE IF EXISTS branches        CASCADE;
    DROP TABLE IF EXISTS app_users       CASCADE;
    DROP TABLE IF EXISTS tenants         CASCADE;
  `)
}
