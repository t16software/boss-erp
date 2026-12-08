/**
 * Migration 0011 — Tenant plan tracking + platform plan flag
 */
import type pg from 'pg'

export async function up(client: pg.PoolClient) {
  await client.query(`
    -- Mark plans that are offered on the public signup page
    ALTER TABLE plans
      ADD COLUMN IF NOT EXISTS is_platform BOOLEAN NOT NULL DEFAULT FALSE;

    -- Track which plan a tenant signed up with
    ALTER TABLE tenants
      ADD COLUMN IF NOT EXISTS plan_id INT REFERENCES plans(id) ON DELETE SET NULL;

    CREATE INDEX IF NOT EXISTS idx_tenants_plan ON tenants(plan_id);
    CREATE INDEX IF NOT EXISTS idx_plans_platform ON plans(is_platform) WHERE is_platform = TRUE;
  `)
}

export async function down(client: pg.PoolClient) {
  await client.query(`
    ALTER TABLE tenants DROP COLUMN IF EXISTS plan_id;
    ALTER TABLE plans   DROP COLUMN IF EXISTS is_platform;
  `)
}
