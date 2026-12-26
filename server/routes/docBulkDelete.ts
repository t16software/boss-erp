/**
 * Delete all / many sales and purchase documents of one kind (Admins) —
 *   POST /api/sales-flow/<kind>/bulk-delete      { ids: number[] } or { all: true }
 *   POST /api/purchase-flow/<kind>/bulk-delete   (same)
 *
 * Each document goes through the normal DELETE of its page, one by one, so every rule that guards a single
 * delete still holds: posted / delivered / received documents must be cancelled, not deleted; a document with
 * a linked one (invoice → credit note, delivery → invoice …) stays; the organisation's "delete posted" switch,
 * role permissions and the activity log apply to each. Those that can't go are reported back with the reason.
 * The organisation's "Bulk delete" switch (Tenant Management) is checked on this path (lib/tenantPolicy.ts).
 * Deleting is a soft delete: everything can be restored from Show Deleted.
 */
import { Router, type Request, type Response } from 'express'
import pool from '../db.js'
import { authenticate, requireRole } from '../middleware/auth.js'

/** List address (after /api/) → its table and number column */
const KINDS: Record<string, { table: string; no: string }> = {
  'sales-flow/proposals':         { table: 'proposals',            no: 'prop_no' },
  'sales-flow/proforma':          { table: 'proforma_invoices',    no: 'pi_no' },
  'sales-flow/packing-lists':     { table: 'packing_lists',        no: 'pl_no' },
  'sales-flow/delivery-vouchers': { table: 'delivery_vouchers',    no: 'dv_no' },
  'sales-flow/invoices':          { table: 'sales_invoices',       no: 'sinv_no' },
  'sales-flow/credit-notes':      { table: 'credit_notes',         no: 'cn_no' },
  'purchase-flow/requests':       { table: 'purchase_requests',    no: 'pr_no' },
  'purchase-flow/quotations':     { table: 'purchase_quotations',  no: 'pq_no' },
  'purchase-flow/orders':         { table: 'purchase_flow_orders', no: 'pf_po_no' },
  'purchase-flow/grns':           { table: 'grns',                 no: 'grn_no' },
  'purchase-flow/invoices':       { table: 'purchase_invoices',    no: 'pinv_no' },
  'purchase-flow/debit-notes':    { table: 'debit_notes',          no: 'dn_no' },
}
const MAX = 2000
const PORT = Number(process.env.PORT ?? 5000)

export const docBulkDeleteRouter = Router()
const PATH = /^\/api\/((?:sales-flow|purchase-flow)\/[a-z-]+)\/bulk-delete\/?$/

docBulkDeleteRouter.post(PATH, authenticate, requireRole('Super Admin', 'Admin'), async (req: Request, res: Response) => {
  const key = PATH.exec(req.originalUrl.split('?')[0])?.[1] ?? ''
  const kind = KINDS[key]
  if (!kind) { res.status(404).json({ error: 'Not found' }); return }
  const b = (req.body ?? {}) as { ids?: unknown; all?: unknown }
  const all = b.all === true
  const ids = Array.isArray(b.ids) ? [...new Set(b.ids.map(Number).filter(n => Number.isInteger(n) && n > 0))] : []
  if (!all && ids.length === 0) { res.status(400).json({ error: 'Choose the documents to delete.' }); return }
  if (ids.length > MAX) { res.status(400).json({ error: `Up to ${MAX} documents at a time.` }); return }

  // The documents in reach (this organisation, the branches this user sees, not already deleted), newest first
  const { rows } = await pool.query<{ id: number; no: string }>(
    `SELECT id, ${kind.no} AS no FROM ${kind.table}
      WHERE tenant_id = $1 AND deleted_at IS NULL ${all ? '' : 'AND id = ANY($2)'}
      ORDER BY id DESC LIMIT ${MAX}`,
    all ? [req.user!.tenantId] : [req.user!.tenantId, ids])

  // One by one through the page's own DELETE (same user, same branch view)
  const headers: Record<string, string> = { Authorization: String(req.headers.authorization ?? '') }
  if (req.headers['x-branch']) headers['X-Branch'] = String(req.headers['x-branch'])
  let deleted = 0
  const skipped: { id: number; docNo: string; reason: string }[] = []
  for (const r of rows) {
    try {
      const out = await fetch(`http://127.0.0.1:${PORT}/api/${key}/${r.id}`, { method: 'DELETE', headers })
      if (out.ok) { deleted++; continue }
      const err = await out.json().catch(() => ({})) as { error?: string }
      skipped.push({ id: r.id, docNo: r.no, reason: err.error || `Could not delete (${out.status})` })
    } catch {
      skipped.push({ id: r.id, docNo: r.no, reason: 'Could not delete just now — try again.' })
    }
  }
  res.json({ documents: deleted, skipped })
})
