/**
 * Migration 0066 — organisation subdomains (acme.<APP_BASE_DOMAIN>)
 *
 * Every database gets the column (tenant rows are copied into tenant databases column by
 * column). The master database also gives existing organisations a subdomain from their
 * code (DEMO → demo) and keeps subdomains unique. The platform organisation (id 1) has none:
 * it lives on the main domain.
 */
import type pg from 'pg'
import { MASTER_DB_NAME } from '../db.js'
import { uniqueSubdomain } from '../lib/subdomain.js'

export async function up(client: pg.PoolClient) {
  await client.query('ALTER TABLE tenants ADD COLUMN IF NOT EXISTS subdomain VARCHAR(40)')
  const { rows: [db] } = await client.query('SELECT current_database() AS name')
  if (db.name !== MASTER_DB_NAME) return

  await client.query('CREATE UNIQUE INDEX IF NOT EXISTS idx_tenants_subdomain ON tenants (lower(subdomain)) WHERE subdomain IS NOT NULL')
  const { rows } = await client.query<{ id: number; code: string }>(
    'SELECT id, code FROM tenants WHERE subdomain IS NULL AND id <> 1 ORDER BY id')
  for (const t of rows) {
    const sub = await uniqueSubdomain(t.code, client)
    await client.query('UPDATE tenants SET subdomain = $1 WHERE id = $2', [sub, t.id])
  }
}

export async function down(client: pg.PoolClient) {
  await client.query('DROP INDEX IF EXISTS idx_tenants_subdomain')
  await client.query('ALTER TABLE tenants DROP COLUMN IF EXISTS subdomain')
}
