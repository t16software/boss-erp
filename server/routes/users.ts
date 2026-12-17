import { Router } from 'express'
import bcrypt from 'bcryptjs'
import { randomBytes } from 'crypto'
import pool, { masterPool, poolForTenant, currentTenantId, PLATFORM_TENANT_ID } from '../db.js'
import { authenticate, requireRole, signToken, forgetAccessCache, ALL_BRANCH_ROLES } from '../middleware/auth.js'
import { toCamel } from '../lib/transform.js'
import { sendPasswordResetEmail } from '../lib/mailer.js'
import { limitUsers } from '../middleware/planLimits.js'
import { SUPPORT_EMAIL } from '../lib/supportSession.js'

/** Generate a random 8-character alphanumeric password */
function generatePassword(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789'
  let pwd = ''
  const bytes = randomBytes(8)
  for (const b of bytes) pwd += chars[b % chars.length]
  return pwd
}

const router = Router()
router.use(authenticate)

/** Safe columns — never expose password_hash */
const SAFE_COLS = 'id, tenant_id, name, email, role, status, last_login, created_at, branch_code'

/** The branch a user works in: the one given if it exists in the organisation, else the main branch */
async function userBranch(tenantId: number, requested: unknown): Promise<string> {
  const { rows } = await poolForTenant(tenantId).query<{ code: string }>(
    `SELECT code FROM branches WHERE tenant_id = $1 AND (code = $2 OR is_main) ORDER BY (code = $2) DESC LIMIT 1`,
    [tenantId, String(requested ?? '').trim().toUpperCase()])
  return rows[0]?.code ?? ''
}

const BCRYPT_ROUNDS = 12

const ALLOWED_ROLES    = new Set(['Super Admin', 'Admin', 'Finance Manager', 'Branch Accountant', 'Auditor'])
// Roles that only a Super Admin can assign (Admins cannot escalate to these)
const SUPER_ADMIN_ONLY_ROLES = new Set(['Super Admin'])
/** A role a user can have: a built-in one, or a custom role of the organisation (Business Control → Roles) */
async function validRole(tenantId: number, role: unknown): Promise<boolean> {
  if (typeof role !== 'string' || !role) return false
  if (ALLOWED_ROLES.has(role)) return true
  const { rows: [r] } = await pool.query('SELECT 1 FROM roles WHERE tenant_id = $1 AND name = $2 AND is_custom', [tenantId, role])
  return !!r
}
const ALLOWED_STATUSES = new Set(['Active', 'Inactive'])
const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,253}\.[^\s@]{2,}$/

/** GET /api/users — Super Admin sees all users; others see only their tenant */
router.get('/', async (req, res, next) => {
  try {
    const isSuperAdmin = req.user!.role === 'Super Admin'
    const tenantId = req.user!.tenantId
    const { q } = req.query as Record<string, string>
    let sql: string
    const params: unknown[] = []
    if (isSuperAdmin) {
      sql = `SELECT ${SAFE_COLS} FROM app_users`
      if (q) { sql += ' WHERE (name ILIKE $1 OR email ILIKE $1)'; params.push(`%${q}%`) }
    } else {
      // The hidden platform support user (lib/supportSession.ts) is not listed
      sql = `SELECT ${SAFE_COLS} FROM app_users WHERE tenant_id = $1 AND LOWER(email) <> '${SUPPORT_EMAIL}'`
      params.push(tenantId)
      if (q) { sql += ' AND (name ILIKE $2 OR email ILIKE $2)'; params.push(`%${q}%`) }
    }
    sql += ' ORDER BY name'
    const { rows } = await pool.query(sql, params)
    res.json(rows.map(toCamel))
  } catch (err) { next(err) }
})

/** GET /api/users/me/scope — the user's branch and the branch this session is limited to ('' = all) */
router.get('/me/scope', async (req, res) => {
  const { rows: [b] } = await pool.query<{ n: number; main: string | null }>(
    `SELECT COUNT(*) FILTER (WHERE status = 'Active')::int AS n,
            (SELECT code FROM branches WHERE tenant_id = $1 AND is_main LIMIT 1) AS main
       FROM branches WHERE tenant_id = $1`, [req.user!.tenantId])
  res.json({
    branchCode: req.user!.branchCode ?? '',
    branchScope: req.user!.branchScope ?? '',
    allBranches: ALL_BRANCH_ROLES.includes(req.user!.role),
    // Forms show a Branch field only when the organisation has more than one active branch
    branchCount: b?.n ?? 0,
    mainBranch: b?.main ?? '',
  })
})

/** PUT /api/users/me — any authenticated user can update their own name */
router.put('/me', async (req, res, next) => {
  try {
    const userId = req.user!.userId
    const { name } = req.body as Record<string, string>
    if (!name?.trim()) { res.status(400).json({ error: 'Name is required' }); return }
    const { rows } = await pool.query(
      `UPDATE app_users SET name = $1 WHERE id = $2 RETURNING ${SAFE_COLS}`,
      [name.trim(), userId]
    )
    if (!rows[0]) { res.status(404).json({ error: 'Not found' }); return }
    res.json(toCamel(rows[0]))
  } catch (err) { next(err) }
})

/** POST /api/users/me/password — change own password (requires current password) */
router.post('/me/password', async (req, res, next) => {
  try {
    const userId = req.user!.userId
    const { currentPassword, newPassword } = req.body as Record<string, string>
    if (!currentPassword || !newPassword) {
      res.status(400).json({ error: 'Both current and new passwords are required' }); return
    }
    if (newPassword.length < 8) {
      res.status(400).json({ error: 'New password must be at least 8 characters' }); return
    }
    const { rows } = await pool.query('SELECT password_hash FROM app_users WHERE id = $1', [userId])
    if (!rows[0]) { res.status(404).json({ error: 'User not found' }); return }
    const valid = await bcrypt.compare(currentPassword, rows[0].password_hash as string)
    if (!valid) { res.status(400).json({ error: 'Current password is incorrect' }); return }
    if (await bcrypt.compare(newPassword, rows[0].password_hash as string)) {
      res.status(400).json({ error: 'Choose a password different from the current one' }); return
    }
    const hash = await bcrypt.hash(newPassword, BCRYPT_ROUNDS)
    await pool.query('UPDATE app_users SET password_hash = $1, must_change_password = FALSE WHERE id = $2', [hash, userId])
    // Fresh, unrestricted session (replaces a temporary-password token)
    const u = req.user!
    // (a "Keep me signed in" session stays kept; every other session of this user is signed out)
    res.json({ ok: true, token: signToken({ id: u.userId, tenantId: u.tenantId, name: u.name ?? u.email, role: u.role, email: u.email }, undefined, { remember: u.rem }) })
  } catch (err) { next(err) }
})

/**
 * POST /api/users/:id/reset-password
 * Super Admin / Admin only. Generates a new password, hashes it, saves it,
 * and sends it to the user's registered email.
 */
router.post('/:id/reset-password', requireRole('Super Admin', 'Admin'), async (req, res, next) => {
  try {
    const tenantId = req.user!.tenantId
    const isSuperAdmin = req.user!.role === 'Super Admin'
    const { rows } = isSuperAdmin
      ? await pool.query(`SELECT ${SAFE_COLS} FROM app_users WHERE id = $1`, [req.params.id])
      : await pool.query(
          `SELECT ${SAFE_COLS} FROM app_users WHERE id = $1 AND tenant_id = $2`,
          [req.params.id, tenantId]
        )
    const user = rows[0]
    if (!user) { res.status(404).json({ error: 'User not found' }); return }

    const newPassword = generatePassword()
    const hash = await bcrypt.hash(newPassword, BCRYPT_ROUNDS)
    await pool.query('UPDATE app_users SET password_hash = $1, must_change_password = TRUE WHERE id = $2', [hash, user.id])

    sendPasswordResetEmail({
      to: user.email as string,
      name: user.name as string,
      password: newPassword,
    }).catch((err: unknown) => console.error('Password reset email failed:', err))

    res.json({ ok: true, email: user.email })
  } catch (err) { next(err) }
})

/** GET /api/users/:id — Super Admin: no tenant filter */
router.get('/:id', async (req, res, next) => {
  try {
    const isSuperAdmin = req.user!.role === 'Super Admin'
    const tenantId = req.user!.tenantId
    const { rows } = isSuperAdmin
      ? await pool.query(`SELECT ${SAFE_COLS} FROM app_users WHERE id = $1`, [req.params.id])
      : await pool.query(
          `SELECT ${SAFE_COLS} FROM app_users WHERE id = $1 AND tenant_id = $2`,
          [req.params.id, tenantId]
        )
    if (!rows[0]) { res.status(404).json({ error: 'Not found' }); return }
    res.json(toCamel(rows[0]))
  } catch (err) { next(err) }
})

/**
 * POST /api/users — create user.
 * Super Admin can supply tenantId in body to create for any tenant;
 * others create within their own tenant.
 */
router.post('/', requireRole('Super Admin', 'Admin'), limitUsers(), async (req, res, next) => {
  try {
    const isSuperAdmin = req.user!.role === 'Super Admin'
    const body = req.body as Record<string, string>
    const tenantId = (isSuperAdmin && body.tenantId)
      ? Number(body.tenantId)
      : req.user!.tenantId
    const { name, email, role, status = 'Active', password } = body
    if (!name?.trim())                   { res.status(400).json({ error: 'name is required' }); return }
    if (!email || !EMAIL_RE.test(email)) { res.status(400).json({ error: 'Valid email is required' }); return }
    if (!await validRole(tenantId, role)) { res.status(400).json({ error: `Choose a role: ${[...ALLOWED_ROLES].join(', ')} or one of your custom roles.` }); return }
    if (!isSuperAdmin && SUPER_ADMIN_ONLY_ROLES.has(role)) { res.status(403).json({ error: 'Only a Super Admin can assign the Super Admin role' }); return }
    if (!ALLOWED_STATUSES.has(status))   { res.status(400).json({ error: 'status must be Active or Inactive' }); return }
    if (!password || password.length < 8) { res.status(400).json({ error: 'password must be at least 8 characters' }); return }
    const hash = await bcrypt.hash(password, BCRYPT_ROUNDS)
    const loginEmail = email.toLowerCase()
    // Reserve the email globally first (user_directory.email is the primary key)
    const { rowCount: reserved } = await masterPool.query(
      `INSERT INTO user_directory (email, tenant_id, user_id) VALUES ($1, $2, 0)
       ON CONFLICT (email) DO NOTHING`,
      [loginEmail, tenantId]
    )
    if (!reserved) { res.status(409).json({ error: 'An account with this email already exists.' }); return }
    try {
      const { rows } = await poolForTenant(tenantId).query(
        `INSERT INTO app_users (tenant_id, name, email, password_hash, role, status, branch_code)
         VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING ${SAFE_COLS}`,
        [tenantId, name, loginEmail, hash, role, status, await userBranch(tenantId, body.branchCode)]
      )
      await masterPool.query('UPDATE user_directory SET user_id = $1 WHERE email = $2', [rows[0].id, loginEmail])
      res.status(201).json(toCamel(rows[0]))
    } catch (err) {
      await masterPool.query('DELETE FROM user_directory WHERE email = $1 AND user_id = 0', [loginEmail])
      throw err
    }
  } catch (err) { next(err) }
})

/** PUT /api/users/:id — Super Admin: no tenant filter */
router.put('/:id', requireRole('Super Admin', 'Admin'), async (req, res, next) => {
  try {
    const isSuperAdmin = req.user!.role === 'Super Admin'
    const tenantId = req.user!.tenantId
    const dirTenantId = currentTenantId() ?? PLATFORM_TENANT_ID
    const { name, email, role, status, password, branchCode } = req.body as Record<string, string>
    const fieldParams: unknown[] = []
    const updates: string[] = []
    let idx = isSuperAdmin ? 2 : 3   // $1=id, [$2=tenantId for non-SA], then fields
    if (name)   { updates.push(`name = $${idx++}`);   fieldParams.push(name) }
    if (email)  {
      if (!EMAIL_RE.test(email)) { res.status(400).json({ error: 'Valid email is required' }); return }
      const { rows: taken } = await masterPool.query(
        'SELECT 1 FROM user_directory WHERE email = $1 AND NOT (tenant_id = $2 AND user_id = $3)',
        [email.toLowerCase(), dirTenantId, Number(req.params.id)]
      )
      if (taken[0]) { res.status(409).json({ error: 'An account with this email already exists.' }); return }
      updates.push(`email = $${idx++}`); fieldParams.push(email.toLowerCase())
    }
    if (role)   {
      if (!await validRole(req.user!.tenantId, role)) { res.status(400).json({ error: `Choose a role: ${[...ALLOWED_ROLES].join(', ')} or one of your custom roles.` }); return }
      if (!isSuperAdmin && SUPER_ADMIN_ONLY_ROLES.has(role)) { res.status(403).json({ error: 'Only a Super Admin can assign the Super Admin role' }); return }
      updates.push(`role = $${idx++}`); fieldParams.push(role)
    }
    if (status) {
      if (!ALLOWED_STATUSES.has(status)) { res.status(400).json({ error: 'status must be Active or Inactive' }); return }
      updates.push(`status = $${idx++}`); fieldParams.push(status)
    }
    if (password) {
      if (password.length < 8) { res.status(400).json({ error: 'password must be at least 8 characters' }); return }
      const hash = await bcrypt.hash(password, BCRYPT_ROUNDS)
      updates.push(`password_hash = $${idx++}`)
      fieldParams.push(hash)
    }
    if (branchCode) {
      const code = await userBranch(dirTenantId, branchCode)
      if (code !== branchCode.trim().toUpperCase()) { res.status(400).json({ error: `Branch "${branchCode}" does not exist.` }); return }
      updates.push(`branch_code = $${idx++}`); fieldParams.push(code)
    }
    if (!updates.length) { res.status(400).json({ error: 'Nothing to update' }); return }
    const { rows } = isSuperAdmin
      ? await pool.query(
          `UPDATE app_users SET ${updates.join(', ')} WHERE id = $1 RETURNING ${SAFE_COLS}`,
          [req.params.id, ...fieldParams]
        )
      : await pool.query(
          `UPDATE app_users SET ${updates.join(', ')} WHERE id = $1 AND tenant_id = $2 RETURNING ${SAFE_COLS}`,
          [req.params.id, tenantId, ...fieldParams]
        )
    if (!rows[0]) { res.status(404).json({ error: 'Not found' }); return }
    if (status || branchCode) forgetAccessCache()   // takes effect on the user's next request
    if (email && rows[0].tenant_id === dirTenantId) {
      await masterPool.query(
        'UPDATE user_directory SET email = $1 WHERE tenant_id = $2 AND user_id = $3',
        [rows[0].email, dirTenantId, rows[0].id]
      )
    }
    res.json(toCamel(rows[0]))
  } catch (err) { next(err) }
})

/** DELETE /api/users/:id — Super Admin: no tenant filter */
router.delete('/:id', requireRole('Super Admin', 'Admin'), async (req, res, next) => {
  try {
    if (Number(req.params.id) === req.user!.userId) {
      res.status(400).json({ error: 'Cannot delete your own account' }); return
    }
    const isSuperAdmin = req.user!.role === 'Super Admin'
    const tenantId = req.user!.tenantId
    const { rows } = isSuperAdmin
      ? await pool.query('DELETE FROM app_users WHERE id = $1 RETURNING id, tenant_id', [req.params.id])
      : await pool.query('DELETE FROM app_users WHERE id = $1 AND tenant_id = $2 RETURNING id, tenant_id', [req.params.id, tenantId])
    if (!rows[0]) { res.status(404).json({ error: 'Not found' }); return }
    forgetAccessCache()
    const dirTenantId = currentTenantId() ?? PLATFORM_TENANT_ID
    if (rows[0].tenant_id === dirTenantId) {
      await masterPool.query('DELETE FROM user_directory WHERE tenant_id = $1 AND user_id = $2', [dirTenantId, rows[0].id])
    }
    res.status(204).end()
  } catch (err) { next(err) }
})

export default router
