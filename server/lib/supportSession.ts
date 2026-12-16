/**
 * Platform support sessions: the Super Admin signs in to an organisation and works in it as its
 * Admin (Organisations → Sign in). The session runs as a hidden "Platform support" user in that
 * organisation's own database, so everything the Super Admin creates there is stamped with a real
 * user of that organisation (never a platform user id that could match one of theirs).
 *
 * The support user can't be signed in to directly: it has no entry in the sign-in directory and an
 * unusable random password. It stays "Inactive" in the organisation (not counted against the plan's
 * users, not listed); the session itself is checked against the Super Admin's own platform account
 * on every request (middleware/auth.ts).
 */
import crypto from 'node:crypto'
import bcrypt from 'bcryptjs'
import { poolForTenant } from '../db.js'
import { signToken } from '../middleware/auth.js'

/** Reserved address (.invalid never resolves) — identifies the support user in every organisation */
export const SUPPORT_EMAIL = 'platform-support@boss-erp.invalid'

/** Find or create the organisation's support user; returns its id */
export async function ensureSupportUser(tenantId: number, displayName: string): Promise<number> {
  const db = poolForTenant(tenantId)
  const name = `${displayName} (Platform support)`.slice(0, 120)
  const { rows: [hit] } = await db.query<{ id: number }>('SELECT id FROM app_users WHERE tenant_id = $1 AND LOWER(email) = $2', [tenantId, SUPPORT_EMAIL])
  if (hit) {
    await db.query(`UPDATE app_users SET name = $1, role = 'Admin', status = 'Inactive', must_change_password = FALSE WHERE id = $2`, [name, hit.id])
    return hit.id
  }
  const unusable = await bcrypt.hash(crypto.randomBytes(32).toString('hex'), 10)
  const { rows: [row] } = await db.query<{ id: number }>(
    `INSERT INTO app_users (tenant_id, name, email, password_hash, role, status, must_change_password)
     VALUES ($1, $2, $3, $4, 'Admin', 'Inactive', FALSE) RETURNING id`, [tenantId, name, SUPPORT_EMAIL, unusable])
  return row.id
}

/**
 * Start a support session in an organisation for a Super Admin (platform user) — from
 * Organisations → Sign in, or by signing in at the organisation's own address. Returns the session
 * token and the user the app shows (with `support`, so the banner and the way back appear).
 */
export async function startSupportSession(tenant: { id: number; name: string }, me: { userId: number; name?: string; email: string }) {
  const display = me.name || me.email
  const supportId = await ensureSupportUser(tenant.id, display)
  const support = { userId: me.userId, name: display, email: me.email, tenantName: tenant.name }
  const user = { id: supportId, tenantId: tenant.id, name: `${display} (Platform support)`, email: SUPPORT_EMAIL, role: 'Admin', branchCode: '' }
  console.info(`[support] ${me.email} signed in to organisation ${tenant.id} (${tenant.name})`)
  return { token: signToken(user, support), user: { ...user, support: { name: display, email: me.email, tenantName: tenant.name } } }
}
