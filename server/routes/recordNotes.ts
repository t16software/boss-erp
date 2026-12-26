/**
 * Internal notes on any record — the same team-only note invoices have (lib/internalNotes.ts), for the
 * modules whose records have no internal_notes column of their own. Stored in record_notes (migration 0114).
 *
 *   GET /api/<module path>/:id/internal-notes   → { body, updatedBy, updatedAt }
 *   PUT /api/<module path>/:id/internal-notes   { body }
 *
 * The address sits under the module's own path (e.g. /api/customers/12/internal-notes), so Roles &
 * Permissions apply as for the record itself: reading the note is "view", saving it is "edit".
 * Never printed, emailed or sent — no document, mail or WhatsApp builder reads record_notes.
 */
import { Router } from 'express'
import pool from '../db.js'
import { authenticate, requireRole } from '../middleware/auth.js'
import { RuleError } from '../lib/sales-rules.js'

/** Module path (after /api/) → the table its records live in. Only these can carry notes. */
export const NOTE_ENTITIES: Record<string, string> = {
  'customers': 'customers', 'vendors': 'vendors', 'products': 'products',
  'vouchers': 'vouchers', 'expenses': 'vouchers', 'letters': 'letters',
  'crm/leads': 'crm_leads', 'crm/deals': 'crm_deals', 'crm/contacts': 'crm_contacts',
  'hrm/employees': 'employees', 'assets': 'assets',
  'mfg/work-orders': 'work_orders', 'mfg/boms': 'boms',
  'fleet/vehicles': 'fleet_vehicles', 'fleet/drivers': 'fleet_drivers', 'fleet/trips': 'fleet_trips',
  'travel/bookings': 'travel_bookings', 'travel/package-bookings': 'travel_package_bookings',
  'inventory/adjustments': 'stock_adjustments', 'pos/orders': 'pos_orders',
  'sales': 'sales_orders', 'purchases': 'purchase_orders',
}
const MAX = 4000

export const recordNotesRouter = Router()
const PATH = /^\/api\/([a-z-]+(?:\/[a-z-]+)?)\/(\d+)\/internal-notes\/?$/

/** The record must exist in this organisation; returns the entity key */
async function recordOf(path: string, tenantId: number): Promise<{ entity: string; id: number } | null> {
  const m = PATH.exec(path)
  if (!m) return null
  const entity = m[1], id = Number(m[2]), table = NOTE_ENTITIES[entity]
  if (!table) return null
  const { rows } = await pool.query(`SELECT 1 FROM ${table} WHERE id = $1 AND tenant_id = $2`, [id, tenantId]).catch(() => ({ rows: [] }))
  return rows.length ? { entity, id } : null
}

recordNotesRouter.get(PATH, authenticate, async (req, res) => {
  const r = await recordOf(req.originalUrl.split('?')[0], req.user!.tenantId)
  if (!r) { res.status(404).json({ error: 'Record not found' }); return }
  const { rows: [n] } = await pool.query(
    'SELECT body, updated_by, updated_at FROM record_notes WHERE tenant_id = $1 AND entity = $2 AND entity_id = $3', [req.user!.tenantId, r.entity, r.id])
  res.json({ body: n?.body ?? '', updatedBy: n?.updated_by ?? '', updatedAt: n?.updated_at ?? null })
})

// Saving: the roles that may change records (Auditor reads only); custom roles by their "edit" permission on the page
const WRITERS = requireRole('Super Admin', 'Admin', 'Finance Manager', 'Branch Accountant')

recordNotesRouter.put(PATH, authenticate, WRITERS, async (req, res) => {
  const u = req.user!
  const r = await recordOf(req.originalUrl.split('?')[0], u.tenantId)
  if (!r) { res.status(404).json({ error: 'Record not found' }); return }
  const body = (req.body as { body?: unknown })?.body
  if (typeof body !== 'string') throw new RuleError('Send the note as text.')
  const text = body.slice(0, MAX)
  const { rows: [n] } = await pool.query(
    `INSERT INTO record_notes (tenant_id, entity, entity_id, body, updated_by_id, updated_by, updated_at)
     VALUES ($1,$2,$3,$4,$5,$6,NOW())
     ON CONFLICT (tenant_id, entity, entity_id) DO UPDATE SET body = EXCLUDED.body, updated_by_id = EXCLUDED.updated_by_id,
       updated_by = EXCLUDED.updated_by, updated_at = NOW()
     RETURNING body, updated_by, updated_at`,
    [u.tenantId, r.entity, r.id, text, u.userId, u.name ?? u.email])
  res.json({ body: n.body, updatedBy: n.updated_by, updatedAt: n.updated_at })
})
