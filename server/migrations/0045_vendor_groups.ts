/**
 * Migration 0045 — Vendor Groups: vendor_groups table + vendor_group column on vendors
 */
import pg from 'pg'

export async function up(client: pg.PoolClient): Promise<void> {
  await client.query(`
    -- ── Vendor Groups ─────────────────────────────────────────────────────────
    CREATE TABLE IF NOT EXISTS vendor_groups (
      id                  SERIAL PRIMARY KEY,
      tenant_id           INT           NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      name                VARCHAR(80)   NOT NULL,
      payment_terms       VARCHAR(60)   NOT NULL DEFAULT 'Immediate',
      credit_limit        NUMERIC(18,2) NOT NULL DEFAULT 0,
      color               VARCHAR(10)   NOT NULL DEFAULT '#64748b',
      description         TEXT          NOT NULL DEFAULT '',
      group_type          VARCHAR(20)   NOT NULL DEFAULT 'normal',
      min_purchase_value  NUMERIC(18,2) NOT NULL DEFAULT 0,
      UNIQUE (tenant_id, name)
    );
    CREATE INDEX IF NOT EXISTS idx_vendor_groups_tenant ON vendor_groups(tenant_id);

    -- Add vendor_group column to vendors table
    ALTER TABLE vendors
      ADD COLUMN IF NOT EXISTS vendor_group VARCHAR(80) NOT NULL DEFAULT '',
      ADD COLUMN IF NOT EXISTS auto_group   VARCHAR(80) NOT NULL DEFAULT '';

    -- RLS
    ALTER TABLE vendor_groups ENABLE ROW LEVEL SECURITY;
    CREATE POLICY rls_vendor_groups ON vendor_groups
      USING (tenant_id = NULLIF(current_setting('app.current_tenant',TRUE),'')::INT);
  `)
}

export async function down(client: pg.PoolClient): Promise<void> {
  await client.query(`
    ALTER TABLE vendors DROP COLUMN IF EXISTS vendor_group, DROP COLUMN IF EXISTS auto_group;
    DROP TABLE IF EXISTS vendor_groups CASCADE;
  `)
}
