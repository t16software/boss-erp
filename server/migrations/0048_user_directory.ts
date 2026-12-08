/**
 * Migration 0048 — Login directory for database-per-tenant
 *
 * Users now live in their tenant's own database, so the master DB keeps a
 * global email → (tenant, user) directory for login and email uniqueness.
 * The table is only populated in the master DB (the one holding tenant 1).
 */
import type pg from 'pg'

export async function up(client: pg.PoolClient) {
  await client.query(`
    CREATE TABLE IF NOT EXISTS user_directory (
      email       VARCHAR(120) PRIMARY KEY,
      tenant_id   INT          NOT NULL,
      user_id     INT          NOT NULL,
      created_at  TIMESTAMPTZ  NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_user_directory_tenant ON user_directory(tenant_id, user_id);
  `)

  const { rows: platform } = await client.query('SELECT 1 FROM tenants WHERE id = 1')
  if (platform.length === 0) return

  await client.query(`
    INSERT INTO user_directory (email, tenant_id, user_id)
    SELECT LOWER(email), tenant_id, id FROM app_users
    ON CONFLICT (email) DO NOTHING
  `)
}

export async function down(client: pg.PoolClient) {
  await client.query('DROP TABLE IF EXISTS user_directory')
}
