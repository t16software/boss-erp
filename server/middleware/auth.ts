/**
 * JWT auth middleware — validates Bearer token and sets req.user
 */
import type { Request, Response, NextFunction } from 'express'
import jwt from 'jsonwebtoken'
import { runWithTenant, masterPool, poolForTenant, PLATFORM_TENANT_ID } from '../db.js'

export interface AuthPayload {
  userId: number
  tenantId: number
  role: string
  email: string
  name?: string
  /** Signed in with a temporary password — only the password change is allowed until it is set */
  pwdChange?: boolean
}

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

/** Issue a session token. A user still on a temporary password gets a restricted one. */
export function signToken(user: { id: number; tenantId: number; name: string; role: string; email: string; mustChangePassword?: boolean }): string {
  const payload: AuthPayload = { userId: user.id, tenantId: user.tenantId, name: user.name, role: user.role, email: user.email }
  if (user.mustChangePassword) payload.pwdChange = true
  return jwt.sign(payload, JWT_SECRET as string, { expiresIn: JWT_EXPIRES } as jwt.SignOptions)
}

// The only calls a restricted (temporary-password) token may make
const PWD_CHANGE_ALLOWED = new Set(['/api/users/me/password'])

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
  // A suspended organisation, or a user whose sign-in was turned off, is signed out at once
  // (not only at the next login). Checked against the database at most every ACCESS_TTL_MS.
  const user = req.user
  hasAccess(user.tenantId, user.userId).then(ok => {
    if (!ok) { res.status(401).json({ error: 'Your access has been turned off. Contact your administrator.', code: 'ACCESS_REVOKED' }); return }
    // Route every `pool` query for the rest of this request to the tenant's own database
    runWithTenant(user.tenantId, next)
  })
}

const ACCESS_TTL_MS = 30_000
const accessCache = new Map<string, { ok: boolean; at: number }>()
/** Forget cached access decisions (after suspending an organisation or changing a user's status) */
export function forgetAccessCache() { accessCache.clear() }

async function hasAccess(tenantId: number, userId: number): Promise<boolean> {
  const key = `${tenantId}:${userId}`
  const hit = accessCache.get(key)
  if (hit && Date.now() - hit.at < ACCESS_TTL_MS) return hit.ok
  let ok = true
  try {
    if (tenantId !== PLATFORM_TENANT_ID) {
      const { rows } = await masterPool.query<{ status: string }>('SELECT status FROM tenants WHERE id = $1', [tenantId])
      if (rows[0] && rows[0].status !== 'Active') ok = false
    }
    if (ok) {
      const { rows } = await poolForTenant(tenantId).query<{ status: string }>('SELECT status FROM app_users WHERE id = $1', [userId])
      if (!rows[0] || rows[0].status !== 'Active') ok = false   // removed or sign-in turned off
    }
  } catch {
    return true   // never lock everyone out because a lookup failed; don't cache the guess
  }
  if (accessCache.size > 10_000) accessCache.clear()
  accessCache.set(key, { ok, at: Date.now() })
  return ok
}

export function requireRole(...roles: string[]) {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (!req.user || !roles.includes(req.user.role)) {
      res.status(403).json({ error: 'Insufficient permissions' })
      return
    }
    next()
  }
}
