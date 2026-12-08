/**
 * Migration 0031 — Plan upgrade audit logs
 *
 * Tracks every time a tenant's plan is changed (upgrade or downgrade).
 * Only Super Admin can query these logs.
 */
import type pg from 'pg'

export async function up(client: pg.PoolClient) {
  await client.query(`
    CREATE TABLE IF NOT EXISTS plan_upgrade_logs (
      id                 SERIAL PRIMARY KEY,
      tenant_id          INT            NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      from_plan_id       INT            REFERENCES plans(id) ON DELETE SET NULL,
      from_plan_name     VARCHAR(120)   NOT NULL DEFAULT '',
      to_plan_id         INT            NOT NULL REFERENCES plans(id) ON DELETE RESTRICT,
      to_plan_name       VARCHAR(120)   NOT NULL DEFAULT '',
      upgraded_by_id     INT            REFERENCES app_users(id) ON DELETE SET NULL,
      upgraded_by_email  VARCHAR(255)   NOT NULL DEFAULT '',
      upgraded_by_name   VARCHAR(255)   NOT NULL DEFAULT '',
      notes              TEXT           NOT NULL DEFAULT '',
      created_at         TIMESTAMPTZ    NOT NULL DEFAULT NOW()
    );

    CREATE INDEX IF NOT EXISTS idx_pul_tenant    ON plan_upgrade_logs(tenant_id);
    CREATE INDEX IF NOT EXISTS idx_pul_created   ON plan_upgrade_logs(created_at DESC);
  `)
}

export async function down(client: pg.PoolClient) {
  await client.query(`DROP TABLE IF EXISTS plan_upgrade_logs;`)
}
