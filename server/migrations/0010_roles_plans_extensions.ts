/**
 * Migration 0010 — Roles, Plans, Extension installs & configs
 */
import type pg from 'pg'

export async function up(client: pg.PoolClient) {
  await client.query(`
    -- ── Custom Roles ──────────────────────────────────────────────────────────
    CREATE TABLE IF NOT EXISTS roles (
      id           SERIAL PRIMARY KEY,
      tenant_id    INT          NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      name         VARCHAR(80)  NOT NULL,
      description  TEXT         NOT NULL DEFAULT '',
      permissions  TEXT[]       NOT NULL DEFAULT '{}',
      is_custom    BOOLEAN      NOT NULL DEFAULT TRUE,
      created_at   TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
      UNIQUE (tenant_id, name)
    );
    CREATE INDEX IF NOT EXISTS idx_roles_tenant ON roles(tenant_id);

    -- ── Subscription Plans ────────────────────────────────────────────────────
    CREATE TABLE IF NOT EXISTS plans (
      id               SERIAL PRIMARY KEY,
      tenant_id        INT             NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      name             VARCHAR(120)    NOT NULL,
      description      TEXT            NOT NULL DEFAULT '',
      monthly_price    NUMERIC(12,2)   NOT NULL DEFAULT 0,
      annual_price     NUMERIC(12,2)   NOT NULL DEFAULT 0,
      currency         VARCHAR(10)     NOT NULL DEFAULT 'INR',
      max_users        INT             NOT NULL DEFAULT 5,
      max_branches     INT             NOT NULL DEFAULT 1,
      included_modules TEXT[]          NOT NULL DEFAULT '{}',
      features         TEXT[]          NOT NULL DEFAULT '{}',
      status           VARCHAR(20)     NOT NULL DEFAULT 'Draft'
                       CHECK (status IN ('Active','Draft','Archived')),
      is_popular       BOOLEAN         NOT NULL DEFAULT FALSE,
      created_at       TIMESTAMPTZ     NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_plans_tenant ON plans(tenant_id);

    -- ── Extension Installs ────────────────────────────────────────────────────
    CREATE TABLE IF NOT EXISTS extension_installs (
      id           SERIAL PRIMARY KEY,
      tenant_id    INT          NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      key          VARCHAR(60)  NOT NULL,
      installed_at TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
      UNIQUE (tenant_id, key)
    );
    CREATE INDEX IF NOT EXISTS idx_ext_installs_tenant ON extension_installs(tenant_id);

    -- ── Extension Configs (Super Admin overrides) ─────────────────────────────
    CREATE TABLE IF NOT EXISTS extension_configs (
      id              SERIAL PRIMARY KEY,
      tenant_id       INT          NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      key             VARCHAR(60)  NOT NULL,
      visible         BOOLEAN      NOT NULL DEFAULT TRUE,
      status_override VARCHAR(20)  NOT NULL DEFAULT 'default',
      price_override  TEXT         NOT NULL DEFAULT '',
      billing_cycle   VARCHAR(20)  NOT NULL DEFAULT '',
      trial_days      INT          NOT NULL DEFAULT 0,
      notes           TEXT         NOT NULL DEFAULT '',
      UNIQUE (tenant_id, key)
    );
    CREATE INDEX IF NOT EXISTS idx_ext_configs_tenant ON extension_configs(tenant_id);
  `)
}

export async function down(client: pg.PoolClient) {
  await client.query(`
    DROP TABLE IF EXISTS extension_configs;
    DROP TABLE IF EXISTS extension_installs;
    DROP TABLE IF EXISTS plans;
    DROP TABLE IF EXISTS roles;
  `)
}
