/**
 * JWT auth middleware — validates Bearer token and sets req.user
 */
import type { Request, Response, NextFunction } from 'express'
import jwt from 'jsonwebtoken'
import { runWithTenant, masterPool, poolForTenant, PLATFORM_TENANT_ID, type BranchScope } from '../db.js'
import { enforceRolePermissions, customRolePasses } from '../lib/permissions.js'
import { trackAction } from '../lib/audit.js'

export interface AuthPayload {
  userId: number
  tenantId: number
  role: string
  email: string
  name?: string
  /** Signed in with a temporary password — only the password change is allowed until it is set */
  pwdChange?: boolean
  /** Set per request by authenticate: the user's own branch, and the branch the request is limited to ('' = all) */
  branchCode?: string
  branchScope?: string
  /** Platform support session: the Super Admin (platform user) working in this organisation as its Admin */
  support?: { userId: number; name: string; email: string; tenantName?: string }
  /** "Keep me signed in on this device": a long session (REMEMBER_EXPIRES_IN, 7 days) */
  rem?: boolean
  /** When the token was issued (seconds) — set by jwt.sign */
  iat?: number
}

/** Roles that work across every branch; everyone else only sees their own branch's records */
export const ALL_BRANCH_ROLES = ['Super Admin', 'Admin']

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      user?: AuthPayload
    }
  }
}

const JWT_SECRET = process.env.JWT_SECRET
if (!JWT_SECRET) throw new Error('JWT_SECRET environment variable is required')
const JWT_EXPIRES = process.env.JWT_EXPIRES_IN ?? '8h'
/** "Keep me signed in on this device" */
const REMEMBER_EXPIRES = process.env.REMEMBER_EXPIRES_IN ?? '7d'

/**
 * Issue a session token. A user still on a temporary password gets a restricted one; `remember`
 * (Keep me signed in) lasts REMEMBER_EXPIRES instead of JWT_EXPIRES. A password change signs every
 * earlier token out (authenticate, password_changed_at).
 */
export function signToken(user: { id: number; tenantId: number; name: string; role: string; email: string; mustChangePassword?: boolean },
  support?: AuthPayload['support'], opts: { remember?: boolean } = {}): string {
  const payload: AuthPayload = { userId: user.id, tenantId: user.tenantId, name: user.name, role: user.role, email: user.email }
  if (user.mustChangePassword) payload.pwdChange = true
  if (support) payload.support = support
  // A temporary-password or support session is never kept long
  const remember = !!opts.remember && !user.mustChangePassword && !support
  if (remember) payload.rem = true
  return jwt.sign(payload, JWT_SECRET as string, { expiresIn: remember ? REMEMBER_EXPIRES : JWT_EXPIRES } as jwt.SignOptions)
}

// The only calls a restricted (temporary-password) token may make
const PWD_CHANGE_ALLOWED = new Set(['/api/users/me/password'])

/** The signed-in user of an Authorization header, or null (no / invalid / expired token) — e.g. to log a sign-out */
export function readToken(header: string | undefined): AuthPayload | null {
  if (!header?.startsWith('Bearer ')) return null
  try { return jwt.verify(header.slice(7), JWT_SECRET as string) as unknown as AuthPayload } catch { return null }
}

export function authenticate(req: Request, res: Response, next: NextFunction): void {
  const header = req.headers.authorization
  if (!header?.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Missing or invalid Authorization header' })
    return
  }
  const token = header.slice(7)
  try {
    const payload = jwt.verify(token, JWT_SECRET as string) as unknown as AuthPayload
    req.user = payload
  } catch {
    res.status(401).json({ error: 'Invalid or expired token' })
    return
  }
  if (req.user.pwdChange && !PWD_CHANGE_ALLOWED.has(req.originalUrl.split('?')[0])) {
    res.status(403).json({ error: 'Set a new password to continue', code: 'PASSWORD_CHANGE_REQUIRED' })
    return
  }
  // Activity log: every change this user makes is recorded once it succeeds (lib/audit.ts)
  trackAction(req, res)
  // A suspended organisation, or a user whose sign-in was turned off, is signed out at once
  // (not only at the next login). Checked against the database at most every ACCESS_TTL_MS.
  const user = req.user
  hasAccess(user.tenantId, user.userId, user.support).then(access => {
    if (!access.ok) { res.status(401).json({ error: 'Your access has been turned off. Contact your administrator.', code: 'ACCESS_REVOKED' }); return }
    // The password was changed after this session started (here or on another device): sign in again
    if (access.pwdAt && (user.iat ?? 0) < access.pwdAt) { res.status(401).json({ error: 'Your password was changed — please sign in again.', code: 'SESSION_ENDED' }); return }
    const scope = branchScopeFor(user.role, access, req.headers['x-branch'])
    user.branchCode = access.branch
    user.branchScope = scope.branch
    // Route every `pool` query for the rest of this request to the tenant's own database,
    // limited to the user's branch (row-level security) unless they work across branches —
    // then check the role's module × event permissions (lib/permissions.ts)
    runWithTenant(user.tenantId, () => { void enforceRolePermissions(req, res, next) }, scope)
  })
}

/**
 * Branch users: their own branch, always.
 * Admins: every branch, or the one picked in the app's branch switcher (X-Branch header);
 * new records go to that branch, else to the admin's own.
 */
function branchScopeFor(role: string, a: Access, header: unknown): BranchScope {
  if (!ALL_BRANCH_ROLES.includes(role)) {
    // Scope unknown (lookup failed) → a branch that matches nothing, never "all branches"
    const own = a.failed || !a.branch ? '#UNAVAILABLE' : a.branch
    return { branch: own, branchDefault: own }
  }
  const picked = typeof header === 'string' ? header.trim().toUpperCase() : ''
  const valid = picked && a.branches.includes(picked) ? picked : ''
  return { branch: valid, branchDefault: valid || a.branch }
}

type Access = { ok: boolean; branch: string; branches: string[]; failed?: boolean
  /** When the password last changed (whole seconds) — tokens issued before it are refused */
  pwdAt?: number }

const ACCESS_TTL_MS = 30_000
const accessCache = new Map<string, { access: Access; at: number }>()
/** Forget cached access decisions (after suspending an organisation or changing a user's status) */
export function forgetAccessCache() { accessCache.clear() }

async function hasAccess(tenantId: number, userId: number, support?: AuthPayload['support']): Promise<Access> {
  const key = `${tenantId}:${userId}${support ? `:s${support.userId}` : ''}`
  const hit = accessCache.get(key)
  if (hit && Date.now() - hit.at < ACCESS_TTL_MS) return hit.access
  let ok = true
  let branch = '', branches: string[] = [], pwdAt: number | undefined
  try {
    // Support session: the Super Admin's own platform account must still be active; the organisation's
    // support user is deliberately "Inactive" (can't sign in by itself), and a suspended organisation
    // can still be entered to put it right
    if (support) {
      const { rows: [sa] } = await masterPool.query<{ role: string; status: string }>(
        'SELECT role, status FROM app_users WHERE id = $1 AND tenant_id = $2', [support.userId, PLATFORM_TENANT_ID])
      ok = sa?.role === 'Super Admin' && sa.status === 'Active'
      if (ok) {
        const { rows } = await poolForTenant(tenantId).query<{ code: string; is_main: boolean }>('SELECT code, is_main FROM branches WHERE tenant_id = $1', [tenantId])
        branches = rows.map(r => r.code); branch = rows.find(r => r.is_main)?.code ?? rows[0]?.code ?? ''
      }
      const access = { ok, branch, branches }
      accessCache.set(key, { access, at: Date.now() })
      return access
    }
    if (tenantId !== PLATFORM_TENANT_ID) {
      const { rows } = await masterPool.query<{ status: string }>('SELECT status FROM tenants WHERE id = $1', [tenantId])
      if (rows[0] && rows[0].status !== 'Active') ok = false
    }
    if (ok) {
      const { rows } = await poolForTenant(tenantId).query<{ status: string; branch: string; branches: string[]; pwd_at: number | null }>(
        `SELECT u.status, FLOOR(EXTRACT(EPOCH FROM u.password_changed_at))::float AS pwd_at,
                COALESCE(NULLIF(u.branch_code, ''), (SELECT code FROM branches WHERE tenant_id = u.tenant_id AND is_main LIMIT 1), '') AS branch,
                ARRAY(SELECT code FROM branches WHERE tenant_id = u.tenant_id) AS branches
           FROM app_users u WHERE u.id = $1`, [userId])
      if (!rows[0] || rows[0].status !== 'Active') ok = false   // removed or sign-in turned off
      else { branch = rows[0].branch; branches = rows[0].branches; pwdAt = rows[0].pwd_at ?? undefined }
    }
  } catch (err) {
    // Never lock everyone out because a lookup failed (don't cache the guess) — but a branch
    // user's scope is unknown then, so fail closed for anything but full-access roles
    console.error('[auth] access lookup failed:', (err as Error).message)
    return { ok: true, branch: '', branches: [], failed: true }
  }
  const access = { ok, branch, branches, pwdAt }
  if (accessCache.size > 10_000) accessCache.clear()
  accessCache.set(key, { access, at: Date.now() })
  return access
}

export function requireRole(...roles: string[]) {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (!req.user || (!roles.includes(req.user.role) && !customRolePasses(req, roles))) {
      res.status(403).json({ error: 'Insufficient permissions' })
      return
    }
    next()
  }
}
