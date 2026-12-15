/**
 * An organisation's users live in its own database; sign-in finds them through the master
 * user_directory (email → tenant). Shared by Tenant Management (/api/tenants/:id/users),
 * Add Tenant (first Admin) and the tenant config import.
 */
import bcrypt from 'bcryptjs'
import { randomBytes } from 'crypto'
import { masterPool, poolForTenant, PLATFORM_TENANT_ID } from '../db.js'
import { sendWelcomeEmail } from './mailer.js'
import { toCamel } from './transform.js'

export const USER_COLS = 'id, tenant_id, name, email, role, status, last_login, created_at, must_change_password, branch_code'
export const USER_EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,253}\.[^\s@]{2,}$/
export const BCRYPT_ROUNDS = 12

/** Roles a Super Admin can give inside an organisation (Super Admin only on the platform itself) */
export const tenantRoles = (tenantId: number) =>
  ['Admin', 'Finance Manager', 'Branch Accountant', 'Auditor', ...(tenantId === PLATFORM_TENANT_ID ? ['Super Admin'] : [])]

export function generatePassword(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789'
  return [...randomBytes(10)].map(b => chars[b % chars.length]).join('')
}

/**
 * Add a user to an organisation: email reserved in the master directory, user in the tenant DB
 * (the given branch, else the main branch). Without a password one is generated, emailed,
 * returned once and must be changed at first sign-in.
 */
export async function createTenantUser(
  t: { id: unknown; name: unknown },
  u: { name: string; email: string; role: string; status: string; password?: string; branch?: string },
): Promise<{ user: Record<string, unknown>; tempPassword?: string } | { error: string; status: number }> {
  const tenantId = t.id as number
  const generated = !u.password
  const password = u.password || generatePassword()
  const hash = await bcrypt.hash(password, BCRYPT_ROUNDS)
  const { rowCount: reserved } = await masterPool.query(
    'INSERT INTO user_directory (email, tenant_id, user_id) VALUES ($1, $2, 0) ON CONFLICT (email) DO NOTHING', [u.email, tenantId])
  if (!reserved) return { error: `An account with ${u.email} already exists.`, status: 409 }
  let user: Record<string, unknown>
  try {
    const { rows } = await poolForTenant(tenantId).query(
      `INSERT INTO app_users (tenant_id, name, email, password_hash, role, status, must_change_password, branch_code)
       VALUES ($1,$2,$3,$4,$5,$6,$7, COALESCE(NULLIF($8, ''), (SELECT code FROM branches WHERE tenant_id = $1 AND is_main), 'MAIN'))
       RETURNING ${USER_COLS}`,
      [tenantId, u.name, u.email, hash, u.role, u.status, generated, u.branch ?? ''])
    user = rows[0]
    await masterPool.query('UPDATE user_directory SET user_id = $1 WHERE email = $2', [user.id, u.email])
  } catch (err) {
    await masterPool.query('DELETE FROM user_directory WHERE email = $1 AND user_id = 0', [u.email])
    throw err
  }
  if (generated) {
    sendWelcomeEmail({ to: u.email, orgName: String(t.name), adminName: u.name, password })
      .catch((err: unknown) => console.error('Welcome email failed:', err))
  }
  return { user: toCamel(user), ...(generated ? { tempPassword: password } : {}) }
}
