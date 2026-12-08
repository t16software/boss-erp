/**
 * Migration 0055 — Business Control storage:
 *   departments                   (Business Control → Departments)
 *   system_config.email_settings  (Business Control → Email: SMTP, password encrypted)
 *   system_config.doc_templates   (Business Control → Templates: sales / purchase / letter pad designs)
 */
import type pg from 'pg'

export async function up(client: pg.PoolClient) {
  await client.query(`
    CREATE TABLE IF NOT EXISTS departments (
      id          SERIAL PRIMARY KEY,
      tenant_id   INT          NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      code        VARCHAR(20)  NOT NULL,
      name        VARCHAR(120) NOT NULL,
      head        VARCHAR(120) NOT NULL DEFAULT '',
      description TEXT         NOT NULL DEFAULT '',
      active      BOOLEAN      NOT NULL DEFAULT TRUE,
      created_at  TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
      UNIQUE (tenant_id, code)
    )
  `)
  await client.query(`
    ALTER TABLE system_config
      ADD COLUMN IF NOT EXISTS email_settings JSONB NOT NULL DEFAULT '{}'::jsonb,
      ADD COLUMN IF NOT EXISTS doc_templates  JSONB NOT NULL DEFAULT '{}'::jsonb
  `)
}

export async function down(client: pg.PoolClient) {
  await client.query('ALTER TABLE system_config DROP COLUMN IF EXISTS doc_templates, DROP COLUMN IF EXISTS email_settings')
  await client.query('DROP TABLE IF EXISTS departments')
}
