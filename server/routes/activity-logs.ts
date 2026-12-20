/**
 * Activity log.
 *   GET  /                 one record's history (the clock icon on a screen) — the screen's entries and the
 *                          server's for that record
 *   POST /                 a screen adds a note to a record's history (who / organisation from the sign-in)
 *   GET  /feed             Admins: everything done in the organisation — filters: from, to, user, area, action, q
 *   GET  /sign-ins         Admins: sign-ins, sign-outs and failed sign-ins
 *   GET  /filters          Admins: the users, areas and actions there are to filter by
 * Mounted at /api/activity-logs (and /api/doc-history).
 */
import { Router } from 'express'
import { authenticate, requireRole } from '../middleware/auth.js'
import { pool } from '../db.js'
import { toCamel } from '../lib/transform.js'

const router = Router()
router.use(authenticate)
const ADMINS = requireRole('Super Admin', 'Admin')

/** A screen's record type → the page the server logs it under (lib/audit.ts uses the permission catalog) */
const SERVER_DOC: Record<string, string> = {
  product: 'products.list', customer: 'customers.list', vendor: 'vendors.list',
  invoice: 'sales.invoice', proforma: 'sales.proforma', proposal: 'sales.proposal', 'packing-list': 'sales.packing',
  delivery: 'sales.delivery', 'credit-note': 'sales.creditNote', 'purchase-order': 'purchases.order',
  'purchase-invoice': 'purchases.invoice', grn: 'purchases.grn', 'debit-note': 'purchases.debitNote',
  'purchase-request': 'purchases.request', 'purchase-quotation': 'purchases.rfq', 'stock-adjustment': 'inventory.adjustment',
  voucher: 'ledgers.vouchers', 'warehouse-location': 'warehouse.locations', 'warehouse-zone': 'warehouse.zones',
  'warehouse-aisle': 'warehouse.aisles', 'warehouse-rack': 'warehouse.racks', 'warehouse-bin': 'warehouse.bins',
}
const SAME_MOMENT_MS = 15_000
/** The kind of change of a screen entry ('created', 'updated', 'status_changed' …) or a server one ('Created', 'Edited' …) */
const kindOf = (action: string) => {
  const a = action.toLowerCase().replace(/_/g, ' ')
  if (a.startsWith('creat')) return 'create'
  if (a.startsWith('delet') || a === 'bulk deleted') return 'delete'
  if (a.startsWith('restor')) return 'restore'
  if (a.startsWith('updat') || a.startsWith('edit') || a.startsWith('status') || a === 'payment recorded') return 'edit'
  return a
}
const sameKind = (a: string, b: string) => kindOf(a) === kindOf(b)

/** GET /api/activity-logs?docType=invoice&docId=5 */
router.get('/', async (req, res) => {
  try {
    const { docType, docId } = req.query
    if (!docType || !docId) {
      res.status(400).json({ error: 'docType and docId are required' })
      return
    }
    const server = SERVER_DOC[String(docType)] ?? ''
    const { rows } = await pool.query(
      `SELECT * FROM activity_logs
         WHERE tenant_id = $1 AND doc_id = $2 AND (doc_type = $3 OR (source = 'server' AND doc_type = $4))
         ORDER BY created_at DESC, id DESC
         LIMIT 300`,
      [req.user!.tenantId, Number(docId), docType, server],
    )
    // A change the screen also wrote (with its "what changed" notes) shows once: the screen's entry. Only the same
    // kind of change counts — a restore right after a delete is its own entry, never hidden behind the delete.
    const app = rows.filter(r => r.source !== 'server')
    const list = rows.filter(r => r.source !== 'server' || !app.some(a =>
      sameKind(String(a.action), String(r.action)) &&
      Math.abs(new Date(a.created_at).getTime() - new Date(r.created_at).getTime()) < SAME_MOMENT_MS))
    res.json(list.slice(0, 200).map(toCamel))
  } catch (e) {
    res.status(500).json({ error: (e as Error).message })
  }
})

/** POST /api/activity-logs — the organisation and the user come from the sign-in, never from the request */
router.post('/', async (req, res) => {
  try {
    const { docType, docId, docNo, action, notes } = req.body as { docType?: string; docId?: number; docNo?: string; action?: string; notes?: string }
    if (!docType || !docId || !action) {
      res.status(400).json({ error: 'docType, docId and action are required' })
      return
    }
    const u = req.user!
    const { rows } = await pool.query(
      `INSERT INTO activity_logs (tenant_id, doc_type, doc_id, doc_no, action, notes, user_email, user_id, user_name, source)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'app')
         RETURNING *`,
      [u.tenantId, String(docType).slice(0, 40), Number(docId), String(docNo ?? '').slice(0, 60), String(action).slice(0, 60),
       String(notes ?? '').slice(0, 2000), u.support ? u.support.email : u.email, u.userId, u.support ? `${u.support.name} (platform support)` : (u.name ?? '')],
    )
    res.status(201).json(toCamel(rows[0]))
  } catch (e) {
    res.status(500).json({ error: (e as Error).message })
  }
})

/** Filters shared by the two lists: period (ISO timestamps), user email, paging (beforeAt + beforeId = the last row seen) */
function base(q: Record<string, unknown>, tenantId: number, emailCol: string) {
  const where: string[] = ['tenant_id = $1']
  const args: unknown[] = [tenantId]
  const add = (sql: string, v: unknown) => { args.push(v); where.push(sql.replace('?', `$${args.length}`)) }
  if (typeof q.from === 'string' && q.from) add('created_at >= ?', q.from)
  if (typeof q.to === 'string' && q.to) add('created_at < ?', q.to)
  if (typeof q.user === 'string' && q.user) add(`LOWER(${emailCol}) = LOWER(?)`, q.user)
  // Newest first by time (not by id — entries need not arrive in time order); the next page starts after the last row seen
  if (typeof q.beforeAt === 'string' && q.beforeAt && typeof q.beforeId === 'string' && /^\d+$/.test(q.beforeId)) {
    args.push(q.beforeAt, Number(q.beforeId))
    where.push(`(created_at, id) < ($${args.length - 1}::timestamptz, $${args.length})`)
  }
  const limit = Math.min(500, Math.max(1, Number(q.limit) || 100))
  return { where, args, add, limit }
}

/** GET /api/activity-logs/feed — what users did (the server's record), newest first */
router.get('/feed', ADMINS, async (req, res) => {
  const q = req.query as Record<string, unknown>
  const { where, args, add, limit } = base(q, req.user!.tenantId, 'user_email')
  where.push(`source = 'server'`)
  if (typeof q.area === 'string' && q.area) add('area = ?', q.area)
  if (typeof q.action === 'string' && q.action) add('action = ?', q.action)
  if (typeof q.q === 'string' && q.q.trim()) {
    args.push(`%${q.q.trim()}%`)
    const n = `$${args.length}`
    where.push(`(doc_no ILIKE ${n} OR notes ILIKE ${n} OR user_name ILIKE ${n} OR user_email ILIKE ${n} OR area ILIKE ${n})`)
  }
  const { rows } = await pool.query(
    `SELECT id, created_at, created_at::text AS at_exact, user_id, user_name, user_email, action, area, doc_type, doc_id, doc_no, notes, ip
       FROM activity_logs WHERE ${where.join(' AND ')} ORDER BY created_at DESC, id DESC LIMIT ${limit + 1}`, args)
  // The screen's "what changed" notes for the same record at the same moment, where the server has none
  const page = rows.slice(0, limit)
  const need = page.filter(r => !r.notes && r.doc_id != null)
  if (need.length) {
    const ids = [...new Set(need.map(r => r.doc_id as number))]
    const { rows: app } = await pool.query(
      `SELECT doc_type, doc_id, notes, created_at FROM activity_logs
        WHERE tenant_id = $1 AND source <> 'server' AND doc_id = ANY($2) AND notes <> ''
          AND created_at BETWEEN $3::timestamptz - interval '1 minute' AND $4::timestamptz + interval '1 minute'`,
      [req.user!.tenantId, ids, need[need.length - 1].created_at, need[0].created_at])
    for (const r of need) {
      const hit = app.find(a => a.doc_id === r.doc_id && SERVER_DOC[a.doc_type] === r.doc_type &&
        Math.abs(new Date(a.created_at).getTime() - new Date(r.created_at).getTime()) < SAME_MOMENT_MS)
      if (hit) r.notes = hit.notes
    }
  }
  res.json({ rows: page.map(({ at_exact: _a, ...r }) => toCamel(r)), more: rows.length > limit, next: nextCursor(page) })
})

/** Where the next page starts: the last row's exact time (microseconds — a JSON date keeps only milliseconds) and id */
const nextCursor = (page: { id: number; at_exact: string }[]) => page.length ? { at: page[page.length - 1].at_exact, id: page[page.length - 1].id } : null

/** GET /api/activity-logs/sign-ins */
router.get('/sign-ins', ADMINS, async (req, res) => {
  const q = req.query as Record<string, unknown>
  const { where, args, add, limit } = base(q, req.user!.tenantId, 'email')
  if (typeof q.event === 'string' && ['sign_in', 'sign_out', 'failed'].includes(q.event)) add('event = ?', q.event)
  const { rows } = await pool.query(
    `SELECT id, created_at, created_at::text AS at_exact, user_id, email, name, event, detail, ip, user_agent
       FROM login_events WHERE ${where.join(' AND ')} ORDER BY created_at DESC, id DESC LIMIT ${limit + 1}`, args)
  const page = rows.slice(0, limit)
  res.json({ rows: page.map(({ at_exact: _a, ...r }) => toCamel(r)), more: rows.length > limit, next: nextCursor(page) })
})

/** GET /api/activity-logs/stats?from&to&user — the period at a glance */
router.get('/stats', ADMINS, async (req, res) => {
  const q = req.query as Record<string, unknown>
  const a = base(q, req.user!.tenantId, 'user_email')
  a.where.push(`source = 'server'`)
  const l = base(q, req.user!.tenantId, 'email')
  const [acts, logins] = await Promise.all([
    pool.query(`SELECT COUNT(*)::int AS actions, COUNT(DISTINCT LOWER(user_email))::int AS people,
                       COUNT(*) FILTER (WHERE action ILIKE '%delet%')::int AS deletions
                  FROM activity_logs WHERE ${a.where.join(' AND ')}`, a.args),
    pool.query(`SELECT COUNT(*) FILTER (WHERE event = 'sign_in')::int AS sign_ins, COUNT(*) FILTER (WHERE event = 'failed')::int AS failed
                  FROM login_events WHERE ${l.where.join(' AND ')}`, l.args),
  ])
  res.json({ ...toCamel(acts.rows[0]), ...toCamel(logins.rows[0]) })
})

/** GET /api/activity-logs/filters — the organisation's users, and the areas / actions in the log */
router.get('/filters', ADMINS, async (req, res) => {
  const t = req.user!.tenantId
  const [users, areas, actions] = await Promise.all([
    pool.query(`SELECT name, email FROM app_users WHERE tenant_id = $1 ORDER BY name`, [t]),
    pool.query(`SELECT DISTINCT area FROM activity_logs WHERE tenant_id = $1 AND source = 'server' AND area <> '' ORDER BY area LIMIT 300`, [t]),
    pool.query(`SELECT DISTINCT action FROM activity_logs WHERE tenant_id = $1 AND source = 'server' ORDER BY action LIMIT 100`, [t]),
  ])
  res.json({ users: users.rows, areas: areas.rows.map(r => r.area), actions: actions.rows.map(r => r.action) })
})

export default router
