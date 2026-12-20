/**
 * Migration 0101 — The platform organisation is now called "BOSS Cloud" (was "BOSS ERP"). Renamed only when it
 * still has the old default name, so a name chosen by hand is kept.
 */
import type pg from 'pg'
import { PLATFORM_TENANT_ID } from '../db.js'

export async function up(client: pg.PoolClient) {
  const { rows } = await client.query(`SELECT to_regclass('public.tenants') IS NOT NULL AS ok`)
  if (!rows[0]?.ok) return
  await client.query(`UPDATE tenants SET name = 'BOSS Cloud' WHERE id = $1 AND name = 'BOSS ERP'`, [PLATFORM_TENANT_ID])
}

export async function down(client: pg.PoolClient) {
  const { rows } = await client.query(`SELECT to_regclass('public.tenants') IS NOT NULL AS ok`)
  if (!rows[0]?.ok) return
  await client.query(`UPDATE tenants SET name = 'BOSS ERP' WHERE id = $1 AND name = 'BOSS Cloud'`, [PLATFORM_TENANT_ID])
}
