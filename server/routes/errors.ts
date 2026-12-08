/**
 * Platform error log
 *
 *   POST   /api/errors/client     a browser reports an error (sign-in optional — errors happen on the
 *                                 login page too); rate-limited and size-limited
 *   GET    /api/errors            Super Admin: list  ?status=open|resolved|all &source &q &tenantId &limit &offset
 *   GET    /api/errors/summary    Super Admin: counts for the page header
 *   PATCH  /api/errors/:id        Super Admin: { resolved: boolean, note? }
 *   DELETE /api/errors/resolved   Super Admin: remove resolved entries
 *
 * Errors live in the master database (error_logs), across every organisation, so only the
 * platform's Super Admin may read them.
 */
import { Router, type Request, type Response, type NextFunction } from 'express'
import jwt from 'jsonwebtoken'
import { masterPool, PLATFORM_TENANT_ID } from '../db.js'
import { authenticate, type AuthPayload } from '../middleware/auth.js'
import { toCamel } from '../lib/transform.js'
import { recordError } from '../lib/errorLog.js'

const router = Router()

/** Platform Super Admin only — a tenant's own admins never see other organisations' errors */
function platformSuperAdmin(req: Request, res: Response, next: NextFunction) {
  if (req.user?.role !== 'Super Admin' || req.user.tenantId !== PLATFORM_TENANT_ID) {
    res.status(403).json({ error: 'The error log is available to the platform Super Admin only.' }); return
  }
  next()
}

// ── Browser reports ────────────────────────────────────────────────────────────
const hits = new Map<string, { n: number; at: number }>()
function tooMany(ip: string) {
  const now = Date.now(), h = hits.get(ip)
  if (!h || now - h.at > 60_000) { hits.set(ip, { n: 1, at: now }); if (hits.size > 5000) hits.clear(); return false }
  return ++h.n > 30
}
const str = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : '')

router.post('/client', async (req, res) => {
  if (tooMany(req.ip ?? '')) { res.status(429).json({ ok: false }); return }
  const b = (req.body ?? {}) as Record<string, unknown>
  const message = str(b.message, 4000).trim()
  if (!message) { res.status(400).json({ ok: false }); return }
  // Who it happened to, when signed in (an invalid / missing token is fine — still logged)
  let user: AuthPayload | null = null
  const h = req.headers.authorization
  if (h?.startsWith('Bearer ') && process.env.JWT_SECRET) {
    try { user = jwt.verify(h.slice(7), process.env.JWT_SECRET) as unknown as AuthPayload } catch { /* anonymous */ }
  }
  void recordError({
    source: 'browser',
    level: b.level === 'warning' ? 'warning' : 'error',
    message, name: str(b.name, 120), stack: str(b.stack, 12000),
    path: str(b.url, 500), method: '',
    tenantId: user?.tenantId ?? null, userId: user?.userId ?? null, userEmail: user?.email ?? '',
    userAgent: String(req.get('user-agent') ?? ''),
    context: {
      kind: str(b.kind, 40), component: str(b.component, 2000), source: str(b.source, 300),
      line: Number(b.line) || undefined, column: Number(b.column) || undefined, release: str(b.release, 40),
    },
  })
  res.status(202).json({ ok: true })
})

// ── Super Admin ────────────────────────────────────────────────────────────────
router.use(authenticate, platformSuperAdmin)

router.get('/summary', async (_req, res) => {
  const { rows: [r] } = await masterPool.query(`
    SELECT COUNT(*) FILTER (WHERE resolved_at IS NULL)                                         AS open,
           COUNT(*) FILTER (WHERE resolved_at IS NULL AND source = 'server')                   AS open_server,
           COUNT(*) FILTER (WHERE resolved_at IS NULL AND source = 'browser')                  AS open_browser,
           COALESCE(SUM(occurrences) FILTER (WHERE last_seen > NOW() - INTERVAL '24 hours'), 0) AS last24h,
           COUNT(DISTINCT tenant_id) FILTER (WHERE resolved_at IS NULL AND tenant_id IS NOT NULL) AS tenants,
           COUNT(*) FILTER (WHERE resolved_at IS NOT NULL)                                     AS resolved,
           MAX(last_seen)                                                                      AS latest
      FROM error_logs`)
  res.json({
    open: Number(r.open), openServer: Number(r.open_server), openBrowser: Number(r.open_browser),
    last24h: Number(r.last24h), tenants: Number(r.tenants), resolved: Number(r.resolved), latest: r.latest,
  })
})

router.get('/', async (req, res) => {
  const where: string[] = []
  const params: unknown[] = []
  const status = String(req.query.status ?? 'open')
  if (status === 'open') where.push('e.resolved_at IS NULL')
  else if (status === 'resolved') where.push('e.resolved_at IS NOT NULL')
  if (req.query.source === 'server' || req.query.source === 'browser') { params.push(req.query.source); where.push(`e.source = $${params.length}`) }
  if (req.query.tenantId) { params.push(Number(req.query.tenantId)); where.push(`e.tenant_id = $${params.length}`) }
  const q = String(req.query.q ?? '').trim()
  if (q) { params.push(`%${q.slice(0, 100)}%`); where.push(`(e.message ILIKE $${params.length} OR e.path ILIKE $${params.length} OR e.user_email ILIKE $${params.length} OR e.code ILIKE $${params.length})`) }
  const limit = Math.min(200, Math.max(1, Number(req.query.limit) || 25))
  const offset = Math.max(0, Number(req.query.offset) || 0)
  const sql = where.length ? `WHERE ${where.join(' AND ')}` : ''
  const [{ rows }, { rows: [{ total }] }] = await Promise.all([
    masterPool.query(
      `SELECT e.*, t.name AS tenant_name, t.code AS tenant_code
         FROM error_logs e LEFT JOIN tenants t ON t.id = e.tenant_id
         ${sql} ORDER BY e.last_seen DESC LIMIT ${limit} OFFSET ${offset}`, params),
    masterPool.query(`SELECT COUNT(*)::int AS total FROM error_logs e ${sql}`, params),
  ])
  res.json({ total, rows: rows.map(toCamel) })
})

router.patch('/:id', async (req, res) => {
  const resolved = req.body?.resolved === true
  const note = str(req.body?.note, 1000)
  const { rows: [row] } = await masterPool.query(
    resolved
      ? `UPDATE error_logs SET resolved_at = NOW(), resolved_by = $2, note = $3 WHERE id = $1 AND resolved_at IS NULL RETURNING *`
      // Re-open — unless the same problem already has a newer open row
      : `UPDATE error_logs SET resolved_at = NULL, resolved_by = '', note = $2 WHERE id = $1 AND resolved_at IS NOT NULL
           AND NOT EXISTS (SELECT 1 FROM error_logs o WHERE o.fingerprint = error_logs.fingerprint AND o.resolved_at IS NULL) RETURNING *`,
    resolved ? [req.params.id, req.user!.email, note] : [req.params.id, note])
  if (!row) { res.status(409).json({ error: resolved ? 'Already resolved.' : 'This error is already open again (it happened since).' }); return }
  res.json(toCamel(row))
})

router.delete('/resolved', async (_req, res) => {
  const { rowCount } = await masterPool.query('DELETE FROM error_logs WHERE resolved_at IS NOT NULL')
  res.json({ removed: rowCount })
})

export default router
