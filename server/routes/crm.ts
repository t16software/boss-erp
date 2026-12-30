/**
 * CRM extension — /api/crm/:entity  (leads | deals | contacts | activities)
 *
 *   GET    /:entity              list
 *   POST   /:entity              create          (validated per field spec)
 *   PUT    /:entity/:id          update
 *   DELETE /:entity/:id          delete
 *   PATCH  /deals/:id/stage      move a deal on the pipeline { stage, lostReason? } (logged in the deal history)
 *   GET    /deals/:id/timeline   stage history + notes / calls / meetings logged on the deal
 *   POST   /deals/:id/customer   won deal -> new customer { name, ... }  or link one { customerId }
 *   PATCH  /activities/:id/done  tick an activity { done }
 *   POST   /leads/:id/convert    lead → contact (+ optional deal) { createDeal, dealTitle, value }
 *   …plus lead capture (channels, capture log, CSV import) in crmCapture.ts
 *
 * Only works while the CRM extension is installed (feature flag 'crm'); Auditors can read only.
 */
import { Router, type RequestHandler } from 'express'
import pool from '../db.js'
import { nextCustomerCode } from '../lib/codes.js'
import { authenticate, requireRole } from '../middleware/auth.js'
import { toCamel } from '../lib/transform.js'
import { RuleError } from '../lib/sales-rules.js'
import { limitCustomers } from '../middleware/planLimits.js'
import { captureRouter } from './crmCapture.js'
import { SUPPORT_EMAIL } from '../lib/supportSession.js'

const router = Router()
router.use(authenticate)

/** CRM must be installed (Extensions marketplace) for this organisation */
const installed: RequestHandler = async (req, res, next) => {
  const { rows } = await pool.query(`SELECT enabled FROM feature_flags WHERE tenant_id = $1 AND key = 'crm'`, [req.user!.tenantId])
  if (!rows[0]?.enabled) { res.status(403).json({ error: 'CRM is not installed — install it from the Extensions marketplace.' }); return }
  next()
}
router.use(installed)
// Lead capture channels, capture log and CSV import (before the generic /:entity routes)
/**
 * The organisation's active users, to assign leads and deals to (searchable "Assigned to" lists).
 * Under /leads, /deals and /channels too, so whoever may open that page can pick from it.
 */
const assignees: RequestHandler = async (req, res, next) => {
  try {
    const { rows } = await pool.query(
      `SELECT id, name, email, role FROM app_users WHERE tenant_id = $1 AND status = 'Active' AND LOWER(email) <> $2 ORDER BY name`,
      [req.user!.tenantId, SUPPORT_EMAIL])
    res.json(rows)
  } catch (err) { next(err) }
}
router.get(['/assignees', '/leads/assignees', '/deals/assignees'], assignees)

/**
 * Fingerprint of the lead list — changes when a lead is added (website, ads, chatbot, a colleague),
 * edited, merged or removed. The CRM page checks it every few seconds and re-reads the list on a change.
 */
router.get('/leads/stamp', async (req, res) => {
  const { rows: [r] } = await pool.query(
    'SELECT COUNT(*)::int AS n, COALESCE(MAX(id), 0) AS last_id, MAX(updated_at) AS at FROM crm_leads WHERE tenant_id = $1',
    [req.user!.tenantId])
  res.json({ stamp: `${r.n}:${r.last_id}:${r.at ? new Date(r.at).getTime() : 0}` })
})

router.use(captureRouter)
const WRITERS = requireRole('Super Admin', 'Admin', 'Finance Manager', 'Branch Accountant')

const LEAD_STATUSES = ['New', 'Contacted', 'Qualified', 'Unqualified', 'Converted']
const DEAL_STAGES = ['Prospecting', 'Proposal', 'Negotiation', 'Closed Won', 'Closed Lost']
const ACTIVITY_TYPES = ['Call', 'Email', 'Meeting', 'Note', 'Task']
const PRIORITIES = ['Low', 'Medium', 'High', 'Hot']
const STAGE_PROBABILITY: Record<string, number> = { Prospecting: 25, Proposal: 50, Negotiation: 75, 'Closed Won': 100, 'Closed Lost': 0 }
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/

type Field = { col: string; label: string; kind: 'text' | 'email' | 'enum' | 'money' | 'pct' | 'date' | 'bool' | 'tags' | 'ref'; max?: number; required?: boolean; options?: string[]; def?: unknown }
const SPECS: Record<string, { table: string; order: string; fields: Record<string, Field> }> = {
  leads: { table: 'crm_leads', order: 'created_at DESC', fields: {
    name:       { col: 'name', label: 'Name', kind: 'text', max: 120, required: true },
    company:    { col: 'company', label: 'Company', kind: 'text', max: 160, required: true },
    email:      { col: 'email', label: 'Email', kind: 'email', max: 200 },
    phone:      { col: 'phone', label: 'Phone', kind: 'text', max: 30 },
    source:     { col: 'source', label: 'Source', kind: 'text', max: 40, def: 'Other' },
    status:     { col: 'status', label: 'Status', kind: 'enum', options: LEAD_STATUSES, def: 'New' },
    assignedTo: { col: 'assigned_to', label: 'Assigned to', kind: 'text', max: 120 },
    notes:      { col: 'notes', label: 'Notes', kind: 'text', max: 2000 },
    campaign:   { col: 'campaign', label: 'Campaign', kind: 'text', max: 160 },
    adName:     { col: 'ad_name', label: 'Ad', kind: 'text', max: 160 },
    message:    { col: 'message', label: 'Message', kind: 'text', max: 2000 },
  } },
  contacts: { table: 'crm_contacts', order: 'name', fields: {
    name:     { col: 'name', label: 'Name', kind: 'text', max: 120, required: true },
    company:  { col: 'company', label: 'Company', kind: 'text', max: 160 },
    position: { col: 'position', label: 'Position', kind: 'text', max: 120 },
    email:    { col: 'email', label: 'Email', kind: 'email', max: 200 },
    phone:    { col: 'phone', label: 'Phone', kind: 'text', max: 30 },
    source:   { col: 'source', label: 'Source', kind: 'text', max: 40, def: 'Other' },
    tags:     { col: 'tags', label: 'Tags', kind: 'tags' },
  } },
  deals: { table: 'crm_deals', order: 'created_at DESC', fields: {
    title:             { col: 'title', label: 'Title', kind: 'text', max: 200, required: true },
    contactName:       { col: 'contact_name', label: 'Contact', kind: 'text', max: 120 },
    company:           { col: 'company', label: 'Company', kind: 'text', max: 160 },
    value:             { col: 'value', label: 'Value', kind: 'money', def: 0 },
    stage:             { col: 'stage', label: 'Stage', kind: 'enum', options: DEAL_STAGES, def: 'Prospecting' },
    probability:       { col: 'probability', label: 'Probability', kind: 'pct', def: 25 },
    expectedCloseDate: { col: 'expected_close_date', label: 'Expected close', kind: 'date' },
    assignedTo:        { col: 'assigned_to', label: 'Assigned to', kind: 'text', max: 120 },
    priority:          { col: 'priority', label: 'Priority', kind: 'enum', options: PRIORITIES, def: 'Medium' },
    description:       { col: 'description', label: 'Description', kind: 'text', max: 4000 },
    lostReason:        { col: 'lost_reason', label: 'Lost reason', kind: 'text', max: 200 },
  } },
  activities: { table: 'crm_activities', order: 'done, due_date NULLS LAST, created_at DESC', fields: {
    type:        { col: 'type', label: 'Type', kind: 'enum', options: ACTIVITY_TYPES, def: 'Call' },
    subject:     { col: 'subject', label: 'Subject', kind: 'text', max: 200, required: true },
    description: { col: 'description', label: 'Description', kind: 'text', max: 4000 },
    relatedTo:   { col: 'related_to', label: 'Related to', kind: 'text', max: 160 },
    dueDate:     { col: 'due_date', label: 'Due date', kind: 'date' },
    done:        { col: 'done', label: 'Done', kind: 'bool', def: false },
    createdBy:   { col: 'created_by', label: 'Created by', kind: 'text', max: 120 },
    dealId:      { col: 'deal_id', label: 'Deal', kind: 'ref' },
  } },
}

/** Clean one field value (throws a RuleError with a readable message) */
function clean(f: Field, raw: unknown): unknown {
  if (raw === undefined || raw === null || raw === '') {
    if (f.required) throw new RuleError(`${f.label} is required.`)
    if (f.kind === 'date') return null
    if (f.kind === 'tags') return '[]'
    if (f.kind === 'ref') return null
    return f.def ?? (f.kind === 'bool' ? false : f.kind === 'money' || f.kind === 'pct' ? 0 : '')
  }
  switch (f.kind) {
    case 'text': case 'email': {
      const v = String(raw).trim()
      if (f.required && !v) throw new RuleError(`${f.label} is required.`)
      if (f.max && v.length > f.max) throw new RuleError(`${f.label} is too long (${f.max} characters max).`)
      if (f.kind === 'email' && v && !EMAIL_RE.test(v)) throw new RuleError(`"${v}" is not a valid email address.`)
      return v
    }
    case 'enum': {
      const v = String(raw)
      if (!f.options!.includes(v)) throw new RuleError(`${f.label} must be one of: ${f.options!.join(', ')}.`)
      return v
    }
    case 'money': {
      const n = Number(raw)
      if (!Number.isFinite(n) || n < 0 || n > 1e12) throw new RuleError(`${f.label} must be a number of 0 or more.`)
      return Math.round(n * 100) / 100
    }
    case 'pct': {
      const n = Number(raw)
      if (!Number.isInteger(n) || n < 0 || n > 100) throw new RuleError(`${f.label} must be a whole number from 0 to 100.`)
      return n
    }
    case 'date': {
      const v = String(raw)
      if (!DATE_RE.test(v) || Number.isNaN(Date.parse(v))) throw new RuleError(`${f.label} must be a valid date.`)
      return v
    }
    case 'bool': return raw === true || raw === 'true'
    case 'ref': {
      const n = Number(raw)
      if (!Number.isInteger(n) || n <= 0) throw new RuleError(`${f.label} is not valid.`)
      return n
    }
    case 'tags': {
      const list = (Array.isArray(raw) ? raw : String(raw).split(',')).map(t => String(t).trim()).filter(Boolean)
      if (list.length > 20 || list.some(t => t.length > 30)) throw new RuleError('Up to 20 tags of 30 characters each.')
      return JSON.stringify([...new Set(list)])
    }
  }
}

/** All fields for a create; only the fields present for an update */
function values(spec: (typeof SPECS)[string], body: Record<string, unknown>, partial: boolean) {
  const out: Record<string, unknown> = {}
  for (const [key, f] of Object.entries(spec.fields)) {
    if (partial && !(key in body)) continue
    out[f.col] = clean(f, body[key])
  }
  return out
}

/** Deal stage side effects: closed deals get a close time and a 0 / 100 % probability */
function dealStage(v: Record<string, unknown>) {
  if (v.stage === 'Closed Won') { v.probability = 100; v.closed_at = new Date() }
  else if (v.stage === 'Closed Lost') { v.probability = 0; v.closed_at = new Date() }
  else if ('stage' in v) v.closed_at = null
}

/** An activity can only point at a deal of the same organisation */
async function checkDeal(v: Record<string, unknown>, tenantId: number) {
  if (v.deal_id == null) return
  const { rowCount } = await pool.query('SELECT 1 FROM crm_deals WHERE id = $1 AND tenant_id = $2', [v.deal_id, tenantId])
  if (!rowCount) throw new RuleError('That deal no longer exists.')
}

/** Record a stage move for the deal timeline */
async function logStage(tenantId: number, dealId: number, from: string | null, to: string, by: string) {
  if (from === to) return
  await pool.query('INSERT INTO crm_deal_history (tenant_id, deal_id, from_stage, to_stage, changed_by) VALUES ($1,$2,$3,$4,$5)', [tenantId, dealId, from, to, by])
}
/** Display name of the signed-in user (the token may carry only the email) */
async function who(req: { user?: { userId: number; name?: string; email: string } }) {
  if (req.user?.name) return req.user.name
  const { rows } = await pool.query('SELECT name FROM app_users WHERE id = $1', [req.user?.userId])
  return rows[0]?.name || req.user?.email || ''
}

const spec = (entity: string) => {
  const s = Object.hasOwn(SPECS, entity) ? SPECS[entity] : undefined
  if (!s) throw new RuleError('Unknown CRM record type.')
  return s
}

router.get('/:entity', async (req, res) => {
  const s = spec(String(req.params.entity))
  const { rows } = await pool.query(`SELECT * FROM ${s.table} WHERE tenant_id = $1 ORDER BY ${s.order}`, [req.user!.tenantId])
  res.json(rows.map(toCamel))
})

router.post('/:entity', WRITERS, async (req, res) => {
  const entity = String(req.params.entity)
  const s = spec(entity)
  const v = values(s, req.body ?? {}, false)
  if (entity === 'deals') dealStage(v)
  if (entity === 'activities') await checkDeal(v, req.user!.tenantId)
  const cols = Object.keys(v)
  const { rows } = await pool.query(
    `INSERT INTO ${s.table} (tenant_id, ${cols.join(', ')}) VALUES ($1, ${cols.map((_, i) => `$${i + 2}`).join(', ')}) RETURNING *`,
    [req.user!.tenantId, ...cols.map(c => v[c])])
  if (entity === 'deals') await logStage(req.user!.tenantId, rows[0].id, null, rows[0].stage, await who(req))
  res.status(201).json(toCamel(rows[0]))
})

router.put('/:entity/:id', WRITERS, async (req, res) => {
  const entity = String(req.params.entity)
  const s = spec(entity)
  const v = values(s, req.body ?? {}, true)
  if (entity === 'deals') dealStage(v)
  if (entity === 'activities') await checkDeal(v, req.user!.tenantId)
  const cols = Object.keys(v)
  if (!cols.length) throw new RuleError('Nothing to update.')
  const before: string | null = entity === 'deals' && 'stage' in v
    ? (await pool.query('SELECT stage FROM crm_deals WHERE id = $1 AND tenant_id = $2', [req.params.id, req.user!.tenantId])).rows[0]?.stage ?? null
    : null
  const { rows } = await pool.query(
    `UPDATE ${s.table} SET ${cols.map((c, i) => `${c} = $${i + 3}`).join(', ')}, updated_at = NOW() WHERE id = $1 AND tenant_id = $2 RETURNING *`,
    [req.params.id, req.user!.tenantId, ...cols.map(c => v[c])])
  if (!rows[0]) { res.status(404).json({ error: 'Record not found' }); return }
  if (before) await logStage(req.user!.tenantId, rows[0].id, before, rows[0].stage, await who(req))
  res.json(toCamel(rows[0]))
})

router.delete('/:entity/:id', WRITERS, async (req, res) => {
  const s = spec(String(req.params.entity))
  const { rowCount } = await pool.query(`DELETE FROM ${s.table} WHERE id = $1 AND tenant_id = $2`, [req.params.id, req.user!.tenantId])
  if (!rowCount) { res.status(404).json({ error: 'Record not found' }); return }
  res.status(204).end()
})

router.patch('/deals/:id/stage', WRITERS, async (req, res) => {
  const tenantId = req.user!.tenantId
  const v: Record<string, unknown> = { stage: clean(SPECS.deals.fields.stage, req.body?.stage) }
  v.lost_reason = v.stage === 'Closed Lost' ? clean(SPECS.deals.fields.lostReason, req.body?.lostReason) : ''
  dealStage(v)
  const { rows: [old] } = await pool.query('SELECT * FROM crm_deals WHERE id = $1 AND tenant_id = $2', [req.params.id, tenantId])
  if (!old) { res.status(404).json({ error: 'Deal not found' }); return }
  if (old.stage === v.stage) { res.json(toCamel(old)); return }
  // Follow the stage's usual win chance unless someone set a custom one
  if (!('probability' in v) && old.probability === STAGE_PROBABILITY[old.stage]) v.probability = STAGE_PROBABILITY[v.stage as string]
  const cols = Object.keys(v)
  const { rows } = await pool.query(
    `UPDATE crm_deals SET ${cols.map((c, i) => `${c} = $${i + 3}`).join(', ')}, updated_at = NOW() WHERE id = $1 AND tenant_id = $2 RETURNING *`,
    [req.params.id, tenantId, ...cols.map(c => v[c])])
  await logStage(tenantId, rows[0].id, old.stage, rows[0].stage, await who(req))
  res.json(toCamel(rows[0]))
})

/** Everything that happened on a deal, newest first */
router.get('/deals/:id/timeline', async (req, res) => {
  const tenantId = req.user!.tenantId
  const { rowCount } = await pool.query('SELECT 1 FROM crm_deals WHERE id = $1 AND tenant_id = $2', [req.params.id, tenantId])
  if (!rowCount) { res.status(404).json({ error: 'Deal not found' }); return }
  const [hist, acts] = await Promise.all([
    pool.query('SELECT * FROM crm_deal_history WHERE deal_id = $1 AND tenant_id = $2 ORDER BY changed_at DESC', [req.params.id, tenantId]),
    pool.query('SELECT * FROM crm_activities WHERE deal_id = $1 AND tenant_id = $2 ORDER BY created_at DESC', [req.params.id, tenantId]),
  ])
  res.json({ history: hist.rows.map(toCamel), activities: acts.rows.map(toCamel) })
})

/** Won deal -> customer: create a new customer from the deal, or link an existing one */
router.post('/deals/:id/customer', WRITERS, (req, res, next) => {
  // Creating a customer counts against the plan's customer limit; linking one does not
  if (req.body?.customerId) { next(); return }
  void limitCustomers()(req, res, next)
}, async (req, res) => {
  const tenantId = req.user!.tenantId
  const body = (req.body ?? {}) as Record<string, unknown>
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    const { rows: [deal] } = await client.query('SELECT * FROM crm_deals WHERE id = $1 AND tenant_id = $2 FOR UPDATE', [req.params.id, tenantId])
    if (!deal) { await client.query('ROLLBACK'); res.status(404).json({ error: 'Deal not found' }); return }
    if (deal.stage !== 'Closed Won') throw new RuleError('Only a won deal can be turned into a customer.')
    if (deal.customer_id) throw new RuleError('This deal is already linked to a customer.')

    let customer
    if (body.customerId) {
      ;({ rows: [customer] } = await client.query('SELECT * FROM customers WHERE id = $1 AND tenant_id = $2 AND deleted_at IS NULL', [Number(body.customerId), tenantId]))
      if (!customer) throw new RuleError('That customer no longer exists.')
    } else {
      const txt = (k: string, label: string, max: number, required = false) => clean({ col: k, label, kind: 'text', max, required }, body[k]) as string
      const name = txt('name', 'Customer name', 120, true)
      const contact = txt('contact', 'Contact person', 120)
      const email = clean({ col: 'email', label: 'Email', kind: 'email', max: 120 }, body.email) as string
      const phone = txt('phone', 'Phone', 30)
      const address = txt('address', 'Address', 1000)
      const gstNo = txt('gstNo', 'GST number', 20).toUpperCase()
      const group = txt('group', 'Group', 80) || 'Retail'
      const { rowCount: dup } = await client.query('SELECT 1 FROM customers WHERE tenant_id = $1 AND LOWER(name) = LOWER($2) AND deleted_at IS NULL', [tenantId, name])
      if (dup) throw new RuleError(`A customer named "${name}" already exists. Choose "Link existing customer" instead.`)
      const code = await nextCustomerCode(client, tenantId)
      const contacts = JSON.stringify(contact ? [{ name: contact, designation: '', phone, email, isPrimary: true }] : [])
      ;({ rows: [customer] } = await client.query(
        `INSERT INTO customers (tenant_id, code, name, cust_group, contact, contacts, email, phone, address, gst_no)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,
        [tenantId, code, name, group, contact, contacts, email, phone, address, gstNo]))
    }
    const { rows: [updated] } = await client.query('UPDATE crm_deals SET customer_id = $2, updated_at = NOW() WHERE id = $1 RETURNING *', [deal.id, customer.id])
    await client.query('COMMIT')
    const c = toCamel(customer) as Record<string, unknown>
    res.status(body.customerId ? 200 : 201).json({ deal: toCamel(updated), customer: { ...c, group: c.custGroup } })
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {})
    throw err
  } finally { client.release() }
})

router.patch('/activities/:id/done', WRITERS, async (req, res) => {
  const { rows } = await pool.query(
    'UPDATE crm_activities SET done = $3, updated_at = NOW() WHERE id = $1 AND tenant_id = $2 RETURNING *',
    [req.params.id, req.user!.tenantId, req.body?.done === true])
  if (!rows[0]) { res.status(404).json({ error: 'Activity not found' }); return }
  res.json(toCamel(rows[0]))
})

/** Lead → contact (and optionally an opening deal); the lead is marked Converted */
router.post('/leads/:id/convert', WRITERS, async (req, res) => {
  const tenantId = req.user!.tenantId
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    const { rows: [lead] } = await client.query('SELECT * FROM crm_leads WHERE id = $1 AND tenant_id = $2 FOR UPDATE', [req.params.id, tenantId])
    if (!lead) { await client.query('ROLLBACK'); res.status(404).json({ error: 'Lead not found' }); return }
    if (lead.status === 'Converted') throw new RuleError('This lead is already converted.')
    const { rows: [contact] } = await client.query(
      `INSERT INTO crm_contacts (tenant_id, name, company, email, phone, source, lead_id) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
      [tenantId, lead.name, lead.company, lead.email, lead.phone, lead.source, lead.id])
    let deal = null
    if (req.body?.createDeal) {
      const title = clean(SPECS.deals.fields.title, req.body.dealTitle || `${lead.company || lead.name} – opportunity`)
      const value = clean(SPECS.deals.fields.value, req.body.value)
      ;({ rows: [deal] } = await client.query(
        `INSERT INTO crm_deals (tenant_id, title, contact_name, company, value, stage, probability, assigned_to, lead_id)
         VALUES ($1,$2,$3,$4,$5,'Prospecting',25,$6,$7) RETURNING *`,
        [tenantId, title, lead.name, lead.company, value, lead.assigned_to, lead.id]))
    }
    const { rows: [updated] } = await client.query(`UPDATE crm_leads SET status = 'Converted', updated_at = NOW() WHERE id = $1 RETURNING *`, [lead.id])
    await client.query('COMMIT')
    res.json({ lead: toCamel(updated), contact: toCamel(contact), deal: deal ? toCamel(deal) : null })
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {})
    throw err
  } finally { client.release() }
})

export default router
