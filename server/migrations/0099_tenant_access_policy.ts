/**
 * Migration 0099 — An organisation's access policy, set by the Super Admin (Tenant Management → Access & flow,
 * lib/tenantPolicy.ts): pages and actions turned off for the whole organisation (a ceiling over its roles),
 * document flow (steps, required previous document, approval before posting) and data rules (import / export,
 * delete, back-dated entries, lock date, record limits). NULL = no restrictions.
 */
import type pg from 'pg'

export async function up(client: pg.PoolClient) {
  await client.query(`ALTER TABLE tenants ADD COLUMN IF NOT EXISTS access_policy JSONB`)
}

export async function down(client: pg.PoolClient) {
  await client.query(`ALTER TABLE tenants DROP COLUMN IF EXISTS access_policy`)
}
