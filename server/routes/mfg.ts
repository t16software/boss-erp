/**
 * Manufacturing / MRP extension  (/api/mfg)  — module key "mrp"
 *
 *   /summary                         overview figures
 *   /work-centres                    machines, lines, labour with cost per hour
 *   /boms                            bills of materials (+ /:id/cost roll-up, /:id/new-version)
 *   /work-orders                     create → release → issue → job cards → complete | cancel
 *   /planning                        MRP plan; /planning/work-orders and /planning/requisition act on it
 *
 * Stock and ledger effects: lib/mfg/production.ts. Access: mrp:read / mrp:write.
 */
import { Router, type RequestHandler } from 'express'
import type { PoolClient } from 'pg'
import pool from '../db.js'
import { authenticate } from '../middleware/auth.js'
import { toCamel } from '../lib/transform.js'
import { RuleError, nextDocNo, sqlDate } from '../lib/sales-rules.js'
import { tenantToday } from '../lib/tenantTime.js'
import { can } from './hrm.js'
import {
  bomDetail, rollupCost, createWorkOrder, updatePlanned, releaseWorkOrder, issueMaterials, updateOperation,
  completeWorkOrder, cancelWorkOrder, shortages, mrpPlan, requisitionFromPlan,
} from '../lib/mfg/production.js'

const router = Router()
router.use(authenticate)
const installed: RequestHandler = async (req, res, next) => {
  const { rows } = await pool.query(`SELECT enabled FROM feature_flags WHERE tenant_id = $1 AND key = 'mrp'`, [req.user!.tenantId])
  if (!rows[0]?.enabled) { res.status(403).json({ error: 'Manufacturing is not installed — install it from the Extensions marketplace.' }); return }
  next()
}
router.use(installed)
const READ = can('mrp:read'), WRITE = can('mrp:write')

const str = (v: unknown, max: number) => String(v ?? '').trim().slice(0, max)
const num = (v: unknown) => Number(v) || 0
const id = (v: unknown) => { const n = Number(v); if (!Number.isInteger(n) || n <= 0) throw new RuleError('Not found.'); return n }
const who = (req: { user?: { name?: string; email: string } }) => req.user!.name ?? req.user!.email
const day = (v: unknown, fallback: string) => { const s = String(v ?? '').trim(); return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : fallback }
const withTx = async <T>(fn: (c: PoolClient) => Promise<T>) => {
  const c = await pool.connect()
  try { await c.query('BEGIN'); const r = await fn(c); await c.query('COMMIT'); return r } catch (e) { await c.query('ROLLBACK'); throw e } finally { c.release() }
}
const dates = (r: Record<string, unknown>) => ({ ...toCamel(r), ...Object.fromEntries(['planned_start', 'planned_end', 'started_at', 'completed_at'].filter(k => k in r).map(k => [k.replace(/_([a-z])/g, (_, ch: string) => ch.toUpperCase()), r[k] ? sqlDate(r[k]) : null])) })

// ── Overview ────────────────────────────────────────────────────────────────────
router.get('/summary', READ, async (req, res) => {
  const t = req.user!.tenantId
  const today = await tenantToday(pool, t)
  const month = today.slice(0, 7)
  const { rows: [s] } = await pool.query(
    `SELECT COUNT(*) FILTER (WHERE status = 'Planned') AS planned, COUNT(*) FILTER (WHERE status = 'Released') AS released,
            COUNT(*) FILTER (WHERE status = 'In Progress') AS in_progress,
            COALESCE(SUM(material_cost) FILTER (WHERE status = 'In Progress'), 0) AS wip_value,
            COUNT(*) FILTER (WHERE status = 'Completed' AND to_char(completed_at, 'YYYY-MM') = $2) AS done_month,
            COALESCE(SUM(total_cost - byproduct_value) FILTER (WHERE status = 'Completed' AND to_char(completed_at, 'YYYY-MM') = $2), 0) AS output_value,
            COALESCE(SUM(qty_produced) FILTER (WHERE status = 'Completed' AND to_char(completed_at, 'YYYY-MM') = $2), 0) AS output_qty,
            COALESCE(SUM(qty_rejected) FILTER (WHERE status = 'Completed' AND to_char(completed_at, 'YYYY-MM') = $2), 0) AS rejected_qty,
            COUNT(*) FILTER (WHERE status IN ('Planned','Released','In Progress') AND planned_end < $3::date) AS late
       FROM work_orders WHERE tenant_id = $1`, [t, month, today])
  const { rows: recent } = await pool.query(
    `SELECT w.id, w.wo_no, w.status, w.qty_planned, w.qty_produced, w.planned_end, w.completed_at, w.priority, p.name AS product_name, p.unit
       FROM work_orders w JOIN products p ON p.id = w.product_id WHERE w.tenant_id = $1 AND w.status <> 'Cancelled' ORDER BY w.created_at DESC LIMIT 8`, [t])
  const { rows: load } = await pool.query(
    `SELECT c.code, c.name, c.hours_per_day, COALESCE(SUM(o.planned_hours) FILTER (WHERE o.status <> 'Done'), 0) AS open_hours
       FROM work_centres c LEFT JOIN work_order_ops o ON o.work_centre_id = c.id LEFT JOIN work_orders w ON w.id = o.work_order_id AND w.status IN ('Planned','Released','In Progress')
      WHERE c.tenant_id = $1 AND c.active AND (o.id IS NULL OR w.id IS NOT NULL) GROUP BY c.id ORDER BY c.code`, [t])
  const plan = await mrpPlan(pool, t)
  res.json({
    planned: num(s.planned), released: num(s.released), inProgress: num(s.in_progress), wipValue: num(s.wip_value), late: num(s.late),
    doneMonth: num(s.done_month), outputValue: num(s.output_value), outputQty: num(s.output_qty), rejectedQty: num(s.rejected_qty),
    toMake: plan.filter(r => r.action === 'make' && r.suggested > 0).length, toBuy: plan.filter(r => r.action === 'buy' && r.suggested > 0).length,
    recent: recent.map(dates), load: load.map(l => ({ code: l.code, name: l.name, hoursPerDay: num(l.hours_per_day), openHours: num(l.open_hours) })),
  })
})

// ── Work centres ────────────────────────────────────────────────────────────────
router.get('/work-centres', READ, async (req, res) => {
  const { rows } = await pool.query('SELECT * FROM work_centres WHERE tenant_id = $1 ORDER BY active DESC, code', [req.user!.tenantId])
  res.json(rows.map(toCamel))
})
const wcVals = (b: Record<string, unknown>) => {
  const code = str(b.code, 20).toUpperCase(), name = str(b.name, 120)
  if (!code || !name) throw new RuleError('Code and name are required.')
  const rate = num(b.costPerHour), hrs = num(b.hoursPerDay) || 8
  if (rate < 0 || rate > 1_000_000 || hrs <= 0 || hrs > 24) throw new RuleError('Cost per hour or hours per day is not valid.')
  return [code, name, ['Machine', 'Line', 'Labour'].includes(String(b.kind)) ? String(b.kind) : 'Machine', rate, hrs, b.active !== false, str(b.notes, 500)]
}
router.post('/work-centres', WRITE, async (req, res) => {
  const { rows: [r] } = await pool.query('INSERT INTO work_centres (tenant_id, code, name, kind, cost_per_hour, hours_per_day, active, notes) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *', [req.user!.tenantId, ...wcVals(req.body ?? {})])
    .catch(e => { if (e.code === '23505') throw new RuleError('That code is already used.'); throw e })
  res.status(201).json(toCamel(r))
})
router.put('/work-centres/:wid', WRITE, async (req, res) => {
  const { rows: [r] } = await pool.query('UPDATE work_centres SET code = $3, name = $4, kind = $5, cost_per_hour = $6, hours_per_day = $7, active = $8, notes = $9 WHERE tenant_id = $1 AND id = $2 RETURNING *', [req.user!.tenantId, id(req.params.wid), ...wcVals(req.body ?? {})])
    .catch(e => { if (e.code === '23505') throw new RuleError('That code is already used.'); throw e })
  if (!r) { res.status(404).json({ error: 'Not found' }); return }
  res.json(toCamel(r))
})
router.delete('/work-centres/:wid', WRITE, async (req, res) => {
  const t = req.user!.tenantId, wid = id(req.params.wid)
  const { rows } = await pool.query(`SELECT 1 FROM bom_operations o JOIN boms b ON b.id = o.bom_id WHERE b.tenant_id = $1 AND o.work_centre_id = $2 UNION ALL SELECT 1 FROM work_order_ops o JOIN work_orders w ON w.id = o.work_order_id WHERE w.tenant_id = $1 AND o.work_centre_id = $2 LIMIT 1`, [t, wid])
  if (rows.length) { await pool.query('UPDATE work_centres SET active = FALSE WHERE tenant_id = $1 AND id = $2', [t, wid]); res.json({ deactivated: true }); return }
  await pool.query('DELETE FROM work_centres WHERE tenant_id = $1 AND id = $2', [t, wid])
  res.status(204).end()
})

// ── Bills of materials ──────────────────────────────────────────────────────────
router.get('/boms', READ, async (req, res) => {
  const t = req.user!.tenantId
  const { rows } = await pool.query(
    `SELECT b.*, p.code AS product_code, p.name AS product_name, p.unit AS product_unit, p.selling_price,
            (SELECT COUNT(*) FROM bom_lines l WHERE l.bom_id = b.id AND l.kind = 'component')::int AS components,
            (SELECT COUNT(*) FROM bom_operations o WHERE o.bom_id = b.id)::int AS operations
       FROM boms b JOIN products p ON p.id = b.product_id WHERE b.tenant_id = $1 ORDER BY p.name, b.version DESC`, [t])
  const out = []
  for (const b of rows) {
    let cost = null
    try { cost = await rollupCost(pool, t, b.id) } catch { /* loop — shown as no cost */ }
    out.push({ ...toCamel(b), cost })
  }
  res.json(out)
})
router.get('/boms/:bid', READ, async (req, res) => {
  const t = req.user!.tenantId
  const d = await bomDetail(pool, t, id(req.params.bid))
  if (!d) { res.status(404).json({ error: 'Not found' }); return }
  let cost = null, costError = ''
  try { cost = await rollupCost(pool, t, d.bom.id) } catch (e) { costError = (e as Error).message }
  res.json({ ...toCamel(d.bom), lines: d.lines.map(toCamel), operations: d.ops.map(toCamel), cost, costError })
})

async function saveBom(c: PoolClient, tenantId: number, bomId: number | null, b: Record<string, unknown>) {
  const productId = Number(b.productId)
  const { rows: [p] } = await c.query('SELECT id, name, type FROM products WHERE tenant_id = $1 AND id = $2 AND deleted_at IS NULL', [tenantId, productId])
  if (!p) throw new RuleError('Choose the product this BOM makes.')
  if (p.type === 'Service') throw new RuleError('A service can\'t be manufactured.')
  const output = num(b.outputQty) || 1
  if (output <= 0) throw new RuleError('Output quantity must be more than zero.')
  const overhead = num(b.overheadPct)
  if (overhead < 0 || overhead > 500) throw new RuleError('Overhead % is not valid.')
  const lines = (Array.isArray(b.lines) ? b.lines : []) as Record<string, unknown>[]
  const ops = (Array.isArray(b.operations) ? b.operations : []) as Record<string, unknown>[]
  const comps = lines.filter(l => l.kind !== 'byproduct')
  if (!comps.length) throw new RuleError('Add at least one component.')
  for (const l of lines) {
    if (Number(l.productId) === productId) throw new RuleError(`${p.name} can't be a component of itself.`)
    if (!(num(l.qty) > 0)) throw new RuleError('Every line needs a quantity.')
    if (num(l.scrapPct) < 0 || num(l.scrapPct) > 100) throw new RuleError('Scrap % must be between 0 and 100.')
  }
  const status = ['Draft', 'Active', 'Archived'].includes(String(b.status)) ? String(b.status) : 'Active'
  let bid = bomId
  if (bid) {
    await c.query(`UPDATE boms SET product_id = $3, name = $4, output_qty = $5, overhead_pct = $6, status = $7, notes = $8, updated_at = NOW() WHERE tenant_id = $1 AND id = $2`,
      [tenantId, bid, productId, str(b.name, 160) || p.name, output, overhead, status, str(b.notes, 2000)])
    await c.query('DELETE FROM bom_lines WHERE bom_id = $1', [bid]); await c.query('DELETE FROM bom_operations WHERE bom_id = $1', [bid])
  } else {
    const { rows: [v] } = await c.query('SELECT COALESCE(MAX(version), 0) + 1 AS v FROM boms WHERE tenant_id = $1 AND product_id = $2', [tenantId, productId])
    const bomNo = await nextDocNo(c, 'boms', 'bom_no', tenantId, b.bomNo, 'BOM-')
    const { rows: [nb] } = await c.query(
      `INSERT INTO boms (tenant_id, bom_no, product_id, name, version, output_qty, overhead_pct, status, notes) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
      [tenantId, bomNo, productId, str(b.name, 160) || p.name, v.v, output, overhead, status, str(b.notes, 2000)])
    bid = nb.id
  }
  let i = 0
  for (const l of lines) await c.query('INSERT INTO bom_lines (bom_id, kind, product_id, qty, scrap_pct, notes, sort_order) VALUES ($1,$2,$3,$4,$5,$6,$7)',
    [bid, l.kind === 'byproduct' ? 'byproduct' : 'component', Number(l.productId), num(l.qty), num(l.scrapPct), str(l.notes, 200), i++])
  for (const o of ops) {
    if (!str(o.name, 120)) throw new RuleError('Every operation needs a name.')
    await c.query('INSERT INTO bom_operations (bom_id, seq, name, work_centre_id, setup_hours, hours_per_unit, notes) VALUES ($1,$2,$3,$4,$5,$6,$7)',
      [bid, Number(o.seq) || (ops.indexOf(o) + 1) * 10, str(o.name, 120), Number(o.workCentreId), num(o.setupHours), num(o.hoursPerUnit), str(o.notes, 200)])
  }
  // Only one default per product; a cycle anywhere is refused
  if (status === 'Active' && b.isDefault !== false) await c.query('UPDATE boms SET is_default = (id = $3) WHERE tenant_id = $1 AND product_id = $2', [tenantId, productId, bid])
  await rollupCost(c, tenantId, bid!)
  return bid!
}
router.post('/boms', WRITE, async (req, res) => {
  const bid = await withTx(c => saveBom(c, req.user!.tenantId, null, req.body ?? {}))
  res.status(201).json({ id: bid })
})
router.put('/boms/:bid', WRITE, async (req, res) => {
  const bid = await withTx(c => saveBom(c, req.user!.tenantId, id(req.params.bid), req.body ?? {}))
  res.json({ id: bid })
})
router.post('/boms/:bid/new-version', WRITE, async (req, res) => {
  const t = req.user!.tenantId
  const d = await bomDetail(pool, t, id(req.params.bid))
  if (!d) { res.status(404).json({ error: 'Not found' }); return }
  const bid = await withTx(c => saveBom(c, t, null, {
    productId: d.bom.product_id, name: d.bom.name, outputQty: d.bom.output_qty, overheadPct: d.bom.overhead_pct, status: 'Draft', notes: d.bom.notes, isDefault: false,
    lines: d.lines.map(l => ({ kind: l.kind, productId: l.product_id, qty: l.qty, scrapPct: l.scrap_pct, notes: l.notes })),
    operations: d.ops.map(o => ({ seq: o.seq, name: o.name, workCentreId: o.work_centre_id, setupHours: o.setup_hours, hoursPerUnit: o.hours_per_unit, notes: o.notes })),
  }))
  res.status(201).json({ id: bid })
})
router.delete('/boms/:bid', WRITE, async (req, res) => {
  const t = req.user!.tenantId, bid = id(req.params.bid)
  const { rows } = await pool.query('SELECT 1 FROM work_orders WHERE tenant_id = $1 AND bom_id = $2 LIMIT 1', [t, bid])
  if (rows.length) { await pool.query(`UPDATE boms SET status = 'Archived', is_default = FALSE WHERE tenant_id = $1 AND id = $2`, [t, bid]); res.json({ archived: true }); return }
  await pool.query('DELETE FROM boms WHERE tenant_id = $1 AND id = $2', [t, bid])
  res.status(204).end()
})

// ── Work orders ─────────────────────────────────────────────────────────────────
const WO_SELECT = `SELECT w.*, p.code AS product_code, p.name AS product_name, p.unit, b.bom_no, b.version AS bom_version
                     FROM work_orders w JOIN products p ON p.id = w.product_id JOIN boms b ON b.id = w.bom_id`
router.get('/work-orders', READ, async (req, res) => {
  const { rows } = await pool.query(`${WO_SELECT} WHERE w.tenant_id = $1 AND ($2 = '' OR w.status = $2) ORDER BY w.created_at DESC LIMIT 500`, [req.user!.tenantId, String(req.query.status ?? '')])
  res.json(rows.map(dates))
})
router.get('/work-orders/:wid', READ, async (req, res) => {
  const t = req.user!.tenantId, wid = id(req.params.wid)
  const { rows: [w] } = await pool.query(`${WO_SELECT} WHERE w.tenant_id = $1 AND w.id = $2`, [t, wid])
  if (!w) { res.status(404).json({ error: 'Not found' }); return }
  const { rows: mats } = await pool.query(`SELECT m.*, p.code, p.name, p.unit, p.stock_qty, p.purchase_price FROM work_order_materials m JOIN products p ON p.id = m.product_id WHERE m.work_order_id = $1 ORDER BY m.kind, m.sort_order`, [wid])
  const { rows: ops } = await pool.query(`SELECT o.*, c.code AS wc_code, c.name AS wc_name FROM work_order_ops o JOIN work_centres c ON c.id = o.work_centre_id WHERE o.work_order_id = $1 ORDER BY o.seq, o.id`, [wid])
  res.json({ ...dates(w), materials: mats.map(toCamel), operations: ops.map(toCamel), shortages: ['Completed', 'Cancelled'].includes(w.status) ? [] : await shortages(pool, t, wid) })
})
router.post('/work-orders', WRITE, async (req, res) => {
  const b = req.body ?? {}
  const wo = await withTx(c => createWorkOrder(c, req.user!.tenantId, {
    productId: Number(b.productId), bomId: b.bomId ? Number(b.bomId) : null, qty: num(b.qty), plannedStart: b.plannedStart || null, plannedEnd: b.plannedEnd || null,
    priority: b.priority, source: 'Manual', reference: str(b.reference, 80), notes: str(b.notes, 2000), by: who(req),
  }))
  res.status(201).json({ id: wo.id, woNo: wo.wo_no })
})
router.put('/work-orders/:wid', WRITE, async (req, res) => {
  const b = req.body ?? {}
  await withTx(c => updatePlanned(c, req.user!.tenantId, id(req.params.wid), { qty: b.qty === undefined ? undefined : num(b.qty), plannedStart: b.plannedStart, plannedEnd: b.plannedEnd, priority: b.priority, notes: b.notes, reference: b.reference }))
  res.json({ ok: true })
})
router.post('/work-orders/:wid/release', WRITE, async (req, res) => { await withTx(c => releaseWorkOrder(c, req.user!.tenantId, id(req.params.wid))); res.json({ ok: true }) })
router.post('/work-orders/:wid/issue', WRITE, async (req, res) => {
  const t = req.user!.tenantId
  const date = day(req.body?.date, await tenantToday(pool, t))
  const r = await withTx(c => issueMaterials(c, t, id(req.params.wid), { date, lines: Array.isArray(req.body?.lines) ? req.body.lines : undefined }))
  res.json(r)
})
router.put('/operations/:oid', WRITE, async (req, res) => {
  const b = req.body ?? {}
  await withTx(c => updateOperation(c, req.user!.tenantId, id(req.params.oid), { status: b.status, actualHours: b.actualHours === '' ? null : b.actualHours, operator: b.operator }))
  res.json({ ok: true })
})
router.post('/work-orders/:wid/complete', WRITE, async (req, res) => {
  const t = req.user!.tenantId, b = req.body ?? {}
  const date = day(b.date, await tenantToday(pool, t))
  const r = await withTx(c => completeWorkOrder(c, t, id(req.params.wid), { date, qtyGood: num(b.qtyGood), qtyRejected: num(b.qtyRejected), returns: Array.isArray(b.returns) ? b.returns : [] }))
  res.json(r)
})
router.post('/work-orders/:wid/cancel', WRITE, async (req, res) => {
  const t = req.user!.tenantId
  await withTx(async c => cancelWorkOrder(c, t, id(req.params.wid), await tenantToday(c, t)))
  res.json({ ok: true })
})

// ── Planning (MRP) ──────────────────────────────────────────────────────────────
router.get('/planning', READ, async (req, res) => { res.json(await mrpPlan(pool, req.user!.tenantId)) })
router.post('/planning/work-orders', WRITE, async (req, res) => {
  const items = (Array.isArray(req.body?.items) ? req.body.items : []) as { productId: number; qty: number }[]
  if (!items.length) throw new RuleError('Choose the products to make.')
  const t = req.user!.tenantId
  const made = await withTx(async c => {
    const out: string[] = []
    for (const it of items) out.push((await createWorkOrder(c, t, { productId: Number(it.productId), qty: num(it.qty), source: 'MRP', reference: 'Manufacturing plan', by: who(req) })).wo_no)
    return out
  })
  res.status(201).json({ workOrders: made })
})
router.post('/planning/requisition', WRITE, async (req, res) => {
  const t = req.user!.tenantId
  const items = (Array.isArray(req.body?.items) ? req.body.items : []) as { productId: number; qty: number }[]
  const pr = await withTx(async c => requisitionFromPlan(c, t, items.map(i => ({ productId: Number(i.productId), qty: num(i.qty) })), who(req), await tenantToday(c, t)))
  res.status(201).json({ prNo: pr.pr_no, id: pr.id })
})

export default router
