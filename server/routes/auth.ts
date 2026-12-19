import { Router } from 'express'
import bcrypt from 'bcryptjs'
import { masterPool, poolForTenant, PLATFORM_TENANT_ID } from '../db.js'
import { signToken, authenticate, readToken } from '../middleware/auth.js'
import { recordLogin } from '../lib/audit.js'
import { tenantForHost } from '../lib/subdomain.js'
import { startSupportSession } from '../lib/supportSession.js'

const router = Router()

// ── Brute-force protection — 5 attempts per IP per 15 minutes (dev: 50 attempts) ─
const MAX_ATTEMPTS = process.env.NODE_ENV === 'production' ? 5 : 50
const WINDOW_MS    = 15 * 60 * 1000
interface RateEntry { count: number; resetAt: number }
const loginAttempts = new Map<string, RateEntry>()

function isRateLimited(ip: string): boolean {
  const now = Date.now()
  const entry = loginAttempts.get(ip)
  if (!entry || now > entry.resetAt) {
    loginAttempts.set(ip, { count: 1, resetAt: now + WINDOW_MS })
    return false
  }
  if (entry.count >= MAX_ATTEMPTS) return true
  entry.count++
  return false
}

// Purge stale entries every 30 minutes to prevent unbounded memory growth
setInterval(() => {
  const now = Date.now()
  for (const [ip, entry] of loginAttempts) {
    if (now > entry.resetAt) loginAttempts.delete(ip)
  }
}, 30 * 60 * 1000)

// Basic email format guard (not a full RFC check — just rejects obvious garbage)
const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,253}\.[^\s@]{2,}$/

/** POST /api/auth/login */
router.post('/login', async (req, res) => {
  const ip = (req.headers['x-forwarded-for'] as string | undefined)?.split(',')[0].trim()
           ?? req.socket.remoteAddress
           ?? 'unknown'

  if (isRateLimited(ip)) {
    res.status(429).json({ error: 'Too many login attempts. Try again in 15 minutes.' })
    return
  }

  const { email, password, host } = req.body as { email?: string; password?: string; host?: string }
  if (!email || !password) {
    res.status(400).json({ error: 'email and password are required' })
    return
  }
  if (!EMAIL_RE.test(email)) {
    res.status(400).json({ error: 'Invalid email format' })
    return
  }

  // Master directory says which tenant DB holds this user (platform users fall back to master)
  const { rows: dir } = await masterPool.query<{ tenant_id: number }>(
    'SELECT tenant_id FROM user_directory WHERE email = $1',
    [email.toLowerCase()]
  ).catch(() => ({ rows: [] as { tenant_id: number }[] }))
  const db = dir[0] ? poolForTenant(dir[0].tenant_id) : masterPool

  const { rows } = await db.query(
    'SELECT id, tenant_id, name, email, password_hash, role, status, must_change_password FROM app_users WHERE LOWER(email) = $1',
    [email.toLowerCase()]
  ).catch(() => ({ rows: [] as Record<string, unknown>[] }))

  const user = rows[0]
  // Activity log: a failed attempt on a known account is recorded (an unknown email has no organisation)
  const failed = (why: string) => { if (user) recordLogin(user.tenant_id as number, { id: user.id as number, email: user.email as string, name: user.name as string }, 'failed', req, why) }
  if (!user || user.status !== 'Active') {
    failed('Account not active')
    res.status(401).json({ error: 'Invalid credentials' })
    return
  }

  const valid = await bcrypt.compare(password, user.password_hash as string)
  if (!valid) {
    failed('Wrong password')
    res.status(401).json({ error: 'Invalid credentials' })
    return
  }

  // On an organisation's own address (acme.<base>) only its people can sign in.
  // Checked after the password, so the address can't be used to find out who has an account.
  const hostTenant = await tenantForHost(host)
  if (hostTenant === 'unknown') {
    res.status(404).json({ error: 'No organisation uses this address. Check the link you were given.' })
    return
  }
  if (hostTenant && hostTenant.id !== user.tenant_id) {
    // The Super Admin may sign in at any organisation's address: they enter it as platform support
    // (its Admin, with the banner and Exit to platform) — lib/supportSession.ts
    if (user.role === 'Super Admin' && user.tenant_id === PLATFORM_TENANT_ID) {
      await db.query('UPDATE app_users SET last_login = NOW() WHERE id = $1', [user.id])
      res.json(await startSupportSession({ id: hostTenant.id, name: hostTenant.name },
        { userId: user.id as number, name: user.name as string, email: user.email as string }))
      return
    }
    res.status(403).json({ error: `This account isn't part of ${hostTenant.name}. Sign in at your own organisation's address.` })
    return
  }
  if (hostTenant && hostTenant.status !== 'Active') {
    res.status(403).json({ error: `${hostTenant.name}'s account is suspended. Contact support.` })
    return
  }
  // A suspended organisation can't sign in from any address (Tenant Management → Controls)
  if (!hostTenant) {
    const { rows: org } = await masterPool.query<{ name: string; status: string }>(
      'SELECT name, status FROM tenants WHERE id = $1', [user.tenant_id]
    ).catch(() => ({ rows: [] as { name: string; status: string }[] }))
    if (org[0] && org[0].status !== 'Active') {
      res.status(403).json({ error: `${org[0].name}'s account is suspended. Contact support.` })
      return
    }
  }

  // update last_login
  await db.query('UPDATE app_users SET last_login = NOW() WHERE id = $1', [user.id])
  recordLogin(user.tenant_id as number, { id: user.id as number, email: user.email as string, name: user.name as string }, 'sign_in', req,
    (req.body as { remember?: unknown })?.remember === true ? 'Kept signed in (7 days)' : '')

  const sessionUser = {
    id: user.id as number, tenantId: user.tenant_id as number, name: user.name as string,
    email: user.email as string, role: user.role as string, mustChangePassword: user.must_change_password === true,
    branchCode: (user.branch_code as string | undefined) ?? '',
  }
  // "Keep me signed in on this device" — a 7-day session instead of the usual one
  const remember = (req.body as { remember?: unknown })?.remember === true
  res.json({ token: signToken(sessionUser, undefined, { remember }), user: sessionUser })
})

/** POST /api/auth/support/exit — leave an organisation the Super Admin signed in to; back to the platform session */
router.post('/support/exit', authenticate, async (req, res) => {
  const s = req.user!.support
  if (!s) { res.status(400).json({ error: 'This is not a platform support session.' }); return }
  const { rows: [u] } = await masterPool.query(
    `SELECT id, tenant_id, name, email, role, status FROM app_users WHERE id = $1 AND tenant_id = $2`, [s.userId, PLATFORM_TENANT_ID])
  if (!u || u.role !== 'Super Admin' || u.status !== 'Active') { res.status(401).json({ error: 'Your platform account is no longer active.' }); return }
  console.info(`[support] ${u.email} left organisation ${req.user!.tenantId}`)
  const sessionUser = { id: u.id as number, tenantId: u.tenant_id as number, name: u.name as string, email: u.email as string, role: u.role as string, branchCode: '' }
  res.json({ token: signToken(sessionUser), user: sessionUser })
})

/** POST /api/auth/logout — the app discards the token; the sign-out goes in the activity log */
router.post('/logout', (req, res) => {
  const u = readToken(req.headers.authorization)   // expired / invalid: nothing to record
  if (u && !u.support) recordLogin(u.tenantId, { id: u.userId, email: u.email, name: u.name }, 'sign_out', req)
  res.json({ ok: true })
})

export default router
