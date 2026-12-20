/**
 * Support Portal — tickets between an organisation and the BOSS Cloud support team.
 * Stored in the master DB so the platform (Super Admin) sees every organisation's tickets.
 *
 *   GET   /api/support/tickets              own organisation's tickets (Super Admin: all)
 *   GET   /api/support/tickets/:id          ticket with its replies
 *   POST  /api/support/tickets              raise a ticket
 *   POST  /api/support/tickets/:id/replies  reply (Super Admin replies as support; a customer reply reopens a resolved ticket)
 *   PATCH /api/support/tickets/:id/status   Super Admin: any status · organisation: Closed / re-Open only
 */
import { Router } from 'express'
import type { Request } from 'express'
import { masterPool } from '../db.js'
import { authenticate } from '../middleware/auth.js'
import { toCamel } from '../lib/transform.js'
import { RuleError } from '../lib/sales-rules.js'

const router = Router()
router.use(authenticate)

const PRIORITIES = ['Low', 'Medium', 'High', 'Critical']
const STATUSES = ['Open', 'In Progress', 'Resolved', 'Closed']
const CATEGORIES = ['Bug', 'How To', 'Integration', 'Feature Request', 'Website Request', 'Billing', 'Account', 'Other']
const isPlatform = (req: Request) => req.user!.role === 'Super Admin'

const TICKET_SELECT = `
  SELECT t.*,
         COALESCE((SELECT json_agg(json_build_object('id', r.id, 'from', r.from_side, 'author', r.author,
                                                    'message', r.message, 'createdAt', r.created_at) ORDER BY r.id)
                     FROM support_replies r WHERE r.ticket_id = t.id), '[]') AS replies
    FROM support_tickets t`

const present = (row: Record<string, unknown>) => toCamel(row)

/** The ticket, if this user may see it */
async function loadTicket(req: Request, id: number) {
  const { rows } = await masterPool.query(`${TICKET_SELECT} WHERE t.id = $1`, [id])
  const t = rows[0]
  if (!t || (!isPlatform(req) && t.tenant_id !== req.user!.tenantId)) return null
  return t
}

router.get('/tickets', async (req, res) => {
  const { rows } = isPlatform(req)
    ? await masterPool.query(`${TICKET_SELECT} ORDER BY t.updated_at DESC`)
    : await masterPool.query(`${TICKET_SELECT} WHERE t.tenant_id = $1 ORDER BY t.updated_at DESC`, [req.user!.tenantId])
  res.json(rows.map(present))
})

router.get('/tickets/:id', async (req, res) => {
  const t = await loadTicket(req, Number(req.params.id))
  if (!t) { res.status(404).json({ error: 'Ticket not found' }); return }
  res.json(present(t))
})

router.post('/tickets', async (req, res) => {
  const b = req.body as Record<string, unknown>
  const subject = String(b.subject ?? '').trim()
  const description = String(b.description ?? '').trim()
  if (!subject) throw new RuleError('Please enter a subject.')
  if (!description) throw new RuleError('Please describe the problem.')
  if (subject.length > 200) throw new RuleError('Subject is too long (200 characters max).')
  if (description.length > 5000) throw new RuleError('Description is too long (5,000 characters max).')
  const priority = PRIORITIES.includes(String(b.priority)) ? String(b.priority) : 'Medium'
  const category = CATEGORIES.includes(String(b.category)) ? String(b.category) : 'Other'
  const author = req.user!.name || req.user!.email

  const client = await masterPool.connect()
  try {
    await client.query('BEGIN')
    await client.query('SELECT pg_advisory_xact_lock(hashtext(\'support_tickets\'))')
    const year = new Date().getFullYear()
    // Highest number this year + 1 — a count would repeat numbers after a ticket is removed
    const { rows: [n] } = await client.query(
      `SELECT COALESCE(MAX(NULLIF(split_part(ticket_no, '-', 3), '')::int), 0) + 1 AS n
         FROM support_tickets WHERE ticket_no ~ $1`, [`^TKT-${year}-[0-9]+$`])
    const { rows: [tn] } = await client.query('SELECT name FROM tenants WHERE id = $1', [req.user!.tenantId])
    const { rows: [t] } = await client.query(
      `INSERT INTO support_tickets (tenant_id, tenant_name, ticket_no, subject, description, category, priority, created_by, created_by_email)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
      [req.user!.tenantId, tn?.name ?? '', `TKT-${year}-${String(n.n).padStart(4, '0')}`, subject, description, category, priority, author, req.user!.email])
    await client.query(
      `INSERT INTO support_replies (ticket_id, from_side, author, message) VALUES ($1, $2, $3, $4)`,
      [t.id, isPlatform(req) ? 'support' : 'tenant', author, description])
    await client.query('COMMIT')
    res.status(201).json(present(await loadTicket(req, t.id)))
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {})
    throw err
  } finally { client.release() }
})

router.post('/tickets/:id/replies', async (req, res) => {
  const t = await loadTicket(req, Number(req.params.id))
  if (!t) { res.status(404).json({ error: 'Ticket not found' }); return }
  const message = String((req.body as Record<string, unknown>).message ?? '').trim()
  if (!message) throw new RuleError('Reply is empty.')
  if (message.length > 5000) throw new RuleError('Reply is too long (5,000 characters max).')
  if (t.status === 'Closed' && !isPlatform(req)) throw new RuleError('This ticket is closed. Please raise a new ticket.')
  const side = isPlatform(req) ? 'support' : 'tenant'
  await masterPool.query(`INSERT INTO support_replies (ticket_id, from_side, author, message) VALUES ($1, $2, $3, $4)`,
    [t.id, side, side === 'support' ? 'BOSS Cloud Support' : (req.user!.name || req.user!.email), message])
  // A customer writing back on a resolved ticket reopens it; a support reply moves a new ticket to In Progress
  const status = side === 'tenant' && t.status === 'Resolved' ? 'Open'
               : side === 'support' && t.status === 'Open' ? 'In Progress' : t.status
  await masterPool.query(`UPDATE support_tickets SET updated_at = NOW(), status = $2::varchar, resolved_at = CASE WHEN $2::varchar = 'Resolved' THEN resolved_at ELSE NULL END WHERE id = $1`, [t.id, status])
  res.status(201).json(present(await loadTicket(req, t.id)))
})

router.patch('/tickets/:id/status', async (req, res) => {
  const t = await loadTicket(req, Number(req.params.id))
  if (!t) { res.status(404).json({ error: 'Ticket not found' }); return }
  const status = String((req.body as Record<string, unknown>).status ?? '')
  if (!STATUSES.includes(status)) throw new RuleError('Invalid status.')
  if (!isPlatform(req) && !['Closed', 'Open'].includes(status)) throw new RuleError('You can close or reopen your ticket; the support team sets the other statuses.')
  await masterPool.query(
    `UPDATE support_tickets SET status = $2::varchar, updated_at = NOW(), resolved_at = CASE WHEN $2::varchar IN ('Resolved','Closed') THEN COALESCE(resolved_at, NOW()) ELSE NULL END WHERE id = $1`,
    [t.id, status])
  res.json(present(await loadTicket(req, t.id)))
})

export default router
