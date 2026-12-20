/**
 * Migration 0062 — platform bootstrap (master database only)
 *
 * On a brand-new database the schema exists but there is no platform organisation, so
 * nobody can log in, and 0034 / 0035 skipped the platform plans. This creates, only when
 * missing:
 *   - the platform tenant (id 1) with its Head Office branch, main store and settings
 *   - the first Super Admin
 *   - the platform plans (0034 + 0035), when there are no platform plans at all
 *
 * Databases that already have these are left as they are — an existing Super Admin's
 * password is never reset and curated plans are not touched.
 *
 * Environment (read on the run that creates them):
 *   SUPERADMIN_EMAIL     default root@freerp.io
 *   SUPERADMIN_PASSWORD  required with NODE_ENV=production (min 10 chars); dev default Admin@123
 *   PLATFORM_ORG_NAME    default BOSS Cloud
 *   PLATFORM_ORG_CODE    default ACME
 *   PLATFORM_CURRENCY    default INR
 *   PLATFORM_TIMEZONE    default Asia/Kolkata
 *
 * Tenant databases skip this migration.
 */
import type pg from 'pg'
import bcrypt from 'bcryptjs'
import { MASTER_DB_NAME, PLATFORM_TENANT_ID } from '../db.js'
import { up as seedPlatformPlans } from './0034_seed_platform_plans.js'
import { up as applyPlanSpec } from './0035_update_platform_plans.js'

async function isMaster(client: pg.PoolClient) {
  const { rows: [r] } = await client.query('SELECT current_database() AS db')
  return r.db === MASTER_DB_NAME
}

export async function up(client: pg.PoolClient) {
  if (!(await isMaster(client))) return

  const currency = process.env.PLATFORM_CURRENCY ?? 'INR'
  const timezone = process.env.PLATFORM_TIMEZONE ?? 'Asia/Kolkata'

  // ── Platform tenant ─────────────────────────────────────────────────────────
  const { rows: platform } = await client.query('SELECT 1 FROM tenants WHERE id = $1', [PLATFORM_TENANT_ID])
  if (platform.length === 0) {
    await client.query(
      `INSERT INTO tenants (id, code, name, currency, timezone, status) VALUES ($1, $2, $3, $4, $5, 'Active')`,
      [PLATFORM_TENANT_ID, process.env.PLATFORM_ORG_CODE ?? 'ACME', process.env.PLATFORM_ORG_NAME ?? 'BOSS Cloud', currency, timezone]
    )
    await client.query(`SELECT setval('tenants_id_seq', GREATEST((SELECT MAX(id) FROM tenants), 1))`)

    // Same defaults onboarding gives a new organisation
    await client.query(
      `INSERT INTO branches (tenant_id, code, name, currency, status) VALUES ($1, 'HQ', 'Head Office', $2, 'Active') ON CONFLICT DO NOTHING`,
      [PLATFORM_TENANT_ID, currency]
    )
    await client.query(
      `INSERT INTO stock_locations (tenant_id, code, name, type) VALUES ($1, 'MAIN', 'Main Store', 'Store') ON CONFLICT DO NOTHING`,
      [PLATFORM_TENANT_ID]
    )
    const now = new Date()
    const fyStart = now.getMonth() >= 3 ? now.getFullYear() : now.getFullYear() - 1
    await client.query(
      `INSERT INTO system_config (tenant_id, fiscal_year, base_currency, timezone) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING`,
      [PLATFORM_TENANT_ID, `${fyStart}-${String(fyStart + 1).slice(-2)}`, currency, timezone]
    )
  }

  // ── First Super Admin ───────────────────────────────────────────────────────
  const { rows: admins } = await client.query(
    `SELECT 1 FROM app_users WHERE tenant_id = $1 AND role = 'Super Admin' LIMIT 1`, [PLATFORM_TENANT_ID]
  )
  if (admins.length === 0) {
    const email = (process.env.SUPERADMIN_EMAIL ?? 'root@freerp.io').trim().toLowerCase()
    const password = process.env.SUPERADMIN_PASSWORD ?? (process.env.NODE_ENV === 'production' ? '' : 'Admin@123')
    if (password.length < 10 && process.env.NODE_ENV === 'production') {
      throw new Error('Set SUPERADMIN_PASSWORD (at least 10 characters) to create the first Super Admin')
    }
    const { rows: taken } = await client.query('SELECT tenant_id FROM user_directory WHERE email = $1', [email])
    if (taken.length > 0) throw new Error(`SUPERADMIN_EMAIL ${email} is already a login of tenant ${taken[0].tenant_id}`)

    const { rows: [user] } = await client.query<{ id: number }>(
      `INSERT INTO app_users (tenant_id, name, email, password_hash, role, status)
       VALUES ($1, 'Super Admin', $2, $3, 'Super Admin', 'Active') RETURNING id`,
      [PLATFORM_TENANT_ID, email, await bcrypt.hash(password, 12)]
    )
    await client.query('INSERT INTO user_directory (email, tenant_id, user_id) VALUES ($1, $2, $3)', [email, PLATFORM_TENANT_ID, user.id])
  }

  // ── Platform plans ──────────────────────────────────────────────────────────
  const { rows: plans } = await client.query(
    'SELECT 1 FROM plans WHERE tenant_id = $1 AND is_platform = TRUE LIMIT 1', [PLATFORM_TENANT_ID]
  )
  if (plans.length === 0) {
    await seedPlatformPlans(client)
    await applyPlanSpec(client)
  }
}

export async function down() {
  // Never remove the platform organisation or its Super Admin on rollback
}
