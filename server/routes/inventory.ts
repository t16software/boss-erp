import { Router } from 'express'
import type { Request, Response } from 'express'
import pool from '../db.js'
import { crudRouter } from '../lib/crud.js'
import { authenticate } from '../middleware/auth.js'
import { toCamel } from '../lib/transform.js'
import type { PoolClient } from 'pg'
import { accountFor, postVoucher, round2 } from '../lib/sales-effects.js'
import { RuleError, sqlDate, nextDocNo } from '../lib/sales-rules.js'

const router = Router()
router.use(authenticate)

const WRITE_ROLES = ['Super Admin', 'Admin', 'Finance Manager', 'Branch Accountant']
const SUPER_ADMIN = 'Super Admin'

/** Fetch all adjustment rows with their items via LEFT JOIN + json_agg */
const ADJ_SELECT = `
  SELECT
    a.id, a.tenant_id, a.adj_no, a.date, a.location_id, a.reason,
    a.status, a.total_variance_cost, a.approved_by, a.notes, a.branch_code,
    COALESCE(
      json_agg(
        json_build_object(
          'id',           i.id,
          'productId',    i.product_id,
          'productCode',  i.product_code,
          'productName',  i.product_name,
          'unit',         i.unit,
          'systemQty',    i.system_qty::float,
          'physicalQty',  i.physical_qty::float,
          'variance',     i.variance::float,
          'unitCost',     i.unit_cost::float,
          'varianceCost', i.variance_cost::float
        ) ORDER BY i.sort_order, i.id
      ) FILTER (WHERE i.id IS NOT NULL),
      '[]'::json
    ) AS items
  FROM stock_adjustments a
  LEFT JOIN stock_adjustment_items i ON i.adj_id = a.id
`

async function insertItems(db: { query: PoolClient['query'] }, adjId: number, items: Record<string, unknown>[]) {
  if (items.length === 0) return
  const vals: unknown[] = []
  const placeholders = items.map((it, idx) => {
    const b = idx * 9
    vals.push(
      adjId,
      it.productId ?? it.product_id,
      it.productCode ?? it.product_code,
      it.productName ?? it.product_name,
      it.unit ?? 'pcs',
      it.systemQty ?? it.system_qty ?? 0,
      it.physicalQty ?? it.physical_qty ?? 0,
      it.unitCost ?? it.unit_cost ?? 0,
      idx,
    )
    return `($${b+1},$${b+2},$${b+3},$${b+4},$${b+5},$${b+6},$${b+7},$${b+8},$${b+9})`
  }).join(',')
  await db.query(
    `INSERT INTO stock_adjustment_items
       (adj_id, product_id, product_code, product_name, unit, system_qty, physical_qty, unit_cost, sort_order)
     VALUES ${placeholders}`,
    vals,
  )
}

async function fetchAdj(id: number) {
  const { rows } = await pool.query(
    ADJ_SELECT + ' WHERE a.id = $1 GROUP BY a.id',
    [id],
  )
  return rows[0] ? toCamel(rows[0]) : null
}

/**
 * Post a stock adjustment: each line's variance (physical − system) becomes an
 * 'Adjustment In' / 'Adjustment Out' movement and changes the product's stock, and the
 * value difference is booked: loss → DR Inventory Adjustments CR Inventory (gain: reverse).
 * Idempotent per adjustment number.
 */
async function postAdjustmentEffects(client: PoolClient, tenantId: number, adjId: number) {
  const { rows: [adj] } = await client.query('SELECT adj_no, date, branch_code FROM stock_adjustments WHERE id = $1', [adjId])
  const { rowCount: done } = await client.query(
    `SELECT 1 FROM stock_movements WHERE tenant_id = $1 AND reference_no = $2 AND type IN ('Adjustment In','Adjustment Out') LIMIT 1`,
    [tenantId, adj.adj_no])
  if (done) return
  const { rows: items } = await client.query(
    `SELECT i.product_id, i.product_code, i.product_name, i.unit, i.variance::float AS variance, i.unit_cost::float AS unit_cost, p.type
       FROM stock_adjustment_items i JOIN products p ON p.id = i.product_id AND p.tenant_id = $2
      WHERE i.adj_id = $1`, [adjId, tenantId])
  let value = 0
  for (const it of items) {
    if (!it.variance || it.type === 'Service') continue
    const qty = Math.abs(it.variance)
    const type = it.variance > 0 ? 'Adjustment In' : 'Adjustment Out'
    await client.query(
      `INSERT INTO stock_movements
         (tenant_id, mov_no, date, type, product_id, product_code, product_name, unit, qty, unit_cost, total_cost, reference_no, branch_code)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
      [tenantId, `SM-${adj.adj_no}-${it.product_id}`.slice(0, 40), sqlDate(adj.date), type, it.product_id, it.product_code,
       it.product_name, it.unit ?? 'Nos', qty, it.unit_cost, round2(qty * it.unit_cost), adj.adj_no, adj.branch_code ?? ''])
    await client.query('UPDATE products SET stock_qty = stock_qty + $1 WHERE id = $2 AND tenant_id = $3', [it.variance, it.product_id, tenantId])
    value += it.variance * it.unit_cost
  }
  value = round2(value)
  if (Math.abs(value) < 0.01) return
  const [inventory, adjust] = [await accountFor(client, tenantId, 'inventory'), await accountFor(client, tenantId, 'stockAdjust')]
  await postVoucher(client, tenantId, `ADJ-${adj.adj_no}`, sqlDate(adj.date), adj.branch_code ?? '', value > 0
    ? [{ coaCode: inventory, debit: value, credit: 0, narration: `Stock gain ${adj.adj_no}` },
       { coaCode: adjust,    debit: 0, credit: value, narration: `Stock gain ${adj.adj_no}` }]
    : [{ coaCode: adjust,    debit: -value, credit: 0, narration: `Stock loss ${adj.adj_no}` },
       { coaCode: inventory, debit: 0, credit: -value, narration: `Stock loss ${adj.adj_no}` }])
}

/** Adjustment lines must name a product and a non-negative physical count */
function assertAdjItems(items: Record<string, unknown>[]) {
  if (items.length === 0) throw new RuleError('Add at least one product to the adjustment.')
  items.forEach((it, n) => {
    if (!(it.productId ?? it.product_id)) throw new RuleError(`Line ${n + 1}: product is missing.`)
    const phys = Number(it.physicalQty ?? it.physical_qty)
    if (!(phys >= 0)) throw new RuleError(`Line ${n + 1} (${it.productName ?? ''}): physical quantity can't be negative.`)
  })
}

/** GET /adjustments */
router.get('/adjustments', async (req: Request, res: Response, next) => {
  try {
    const isSuperAdmin = req.user!.role === SUPER_ADMIN
    const params: unknown[] = []
    const where = isSuperAdmin ? '' : (params.push(req.user!.tenantId), 'WHERE a.tenant_id = $1')
    const { rows } = await pool.query(ADJ_SELECT + where + ' GROUP BY a.id ORDER BY a.date DESC, a.id DESC', params)
    res.json(rows.map(toCamel))
  } catch (err) { next(err) }
})

/** POST /adjustments */
router.post('/adjustments', async (req: Request, res: Response, next) => {
  try {
    if (!WRITE_ROLES.includes(req.user!.role)) { res.status(403).json({ error: 'Insufficient permissions' }); return }
    const tenantId = req.user!.tenantId
    const b = req.body as Record<string, unknown>
    const items = Array.isArray(b.items) ? b.items as Record<string, unknown>[] : []
    assertAdjItems(items)
    const status = String(b.status ?? 'Draft')
    if (!['Draft', 'Posted'].includes(status)) throw new RuleError(`A new adjustment can't start as ${status}.`)
    if (!(b.locationId ?? b.location_id)) {
      const { rows: loc } = await pool.query(`SELECT id FROM stock_locations WHERE tenant_id = $1 AND status = 'Active' ORDER BY id LIMIT 1`, [tenantId])
      if (!loc[0]) throw new RuleError('Add a stock location first (Warehouse → Locations).')
      b.locationId = loc[0].id
    }
    if (!String(b.reason ?? '').trim()) b.reason = 'Physical Count'
    const client = await pool.connect()
    try {
    await client.query('BEGIN')
    const adjNo = await nextDocNo(client, 'stock_adjustments', 'adj_no', tenantId, b.adjNo ?? b.adj_no, 'ADJ-', 5)
    const { rows: [adj] } = await client.query(
      `INSERT INTO stock_adjustments
         (tenant_id, adj_no, date, location_id, reason, status, total_variance_cost, approved_by, notes, branch_code)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`,
      [
        tenantId,
        adjNo,
        b.date,
        b.locationId ?? b.location_id,
        b.reason,
        status,
        b.totalVarianceCost ?? b.total_variance_cost ?? 0,
        status === 'Posted' ? req.user!.email : null,
        b.notes ?? '',
        b.branchCode ?? b.branch_code ?? '',
      ],
    )
    await insertItems(client, adj.id as number, items)
    if (status === 'Posted') await postAdjustmentEffects(client, tenantId, adj.id as number)
    await client.query('COMMIT')
    res.status(201).json(await fetchAdj(adj.id as number))
    } catch (err) { await client.query('ROLLBACK').catch(() => {}); throw err } finally { client.release() }
  } catch (err) { next(err) }
})

/** PUT /adjustments/:id */
router.put('/adjustments/:id', async (req: Request, res: Response, next) => {
  try {
    if (!WRITE_ROLES.includes(req.user!.role)) { res.status(403).json({ error: 'Insufficient permissions' }); return }
    const id = Number(req.params.id)
    const tenantId = req.user!.tenantId
    const isSuperAdmin = req.user!.role === SUPER_ADMIN
    const b = req.body as Record<string, unknown>
    const items = Array.isArray(b.items) ? b.items as Record<string, unknown>[] : []
    const { rows: prevRows } = await pool.query('SELECT status, tenant_id FROM stock_adjustments WHERE id = $1', [id])
    const prev = prevRows[0]
    if (!prev || (!isSuperAdmin && prev.tenant_id !== tenantId)) { res.status(404).json({ error: 'Not found' }); return }
    if (prev.status !== 'Draft') throw new RuleError(`This adjustment is already ${prev.status} and can't be changed.`)
    if (!['Draft', 'Posted', 'Rejected'].includes(String(b.status))) throw new RuleError('Invalid adjustment status.')
    assertAdjItems(items)
    if (b.status === 'Posted') b.approvedBy = req.user!.email
    const baseParams = [
      b.adjNo ?? b.adj_no, b.date, b.locationId ?? b.location_id, b.reason, b.status,
      b.totalVarianceCost ?? b.total_variance_cost ?? 0,
      b.approvedBy ?? b.approved_by ?? null,
      b.notes ?? '', b.branchCode ?? b.branch_code ?? '', id,
    ]
    const sql = isSuperAdmin
      ? `UPDATE stock_adjustments SET adj_no=$1,date=$2,location_id=$3,reason=$4,status=$5,total_variance_cost=$6,approved_by=$7,notes=$8,branch_code=$9 WHERE id=$10`
      : `UPDATE stock_adjustments SET adj_no=$1,date=$2,location_id=$3,reason=$4,status=$5,total_variance_cost=$6,approved_by=$7,notes=$8,branch_code=$9 WHERE id=$10 AND tenant_id=$11`
    const params = isSuperAdmin ? baseParams : [...baseParams, tenantId]
    const client = await pool.connect()
    try {
      await client.query('BEGIN')
      await client.query(sql, params)
      await client.query('DELETE FROM stock_adjustment_items WHERE adj_id=$1', [id])
      await insertItems(client, id, items)
      if (b.status === 'Posted') await postAdjustmentEffects(client, prev.tenant_id, id)
      await client.query('COMMIT')
    } catch (err) { await client.query('ROLLBACK').catch(() => {}); throw err } finally { client.release() }
    res.json(await fetchAdj(id))
  } catch (err) { next(err) }
})

/** DELETE /adjustments/:id */
router.delete('/adjustments/:id', async (req: Request, res: Response, next) => {
  try {
    if (!WRITE_ROLES.includes(req.user!.role)) { res.status(403).json({ error: 'Insufficient permissions' }); return }
    const id = Number(req.params.id)
    const isSuperAdmin = req.user!.role === SUPER_ADMIN
    const { rows: cur } = await pool.query('SELECT status FROM stock_adjustments WHERE id = $1', [id])
    if (cur[0]?.status === 'Posted') throw new RuleError('A posted adjustment has changed stock and accounts and can\'t be deleted.')
    await pool.query(
      isSuperAdmin
        ? 'DELETE FROM stock_adjustments WHERE id=$1'
        : 'DELETE FROM stock_adjustments WHERE id=$1 AND tenant_id=$2',
      isSuperAdmin ? [id] : [id, req.user!.tenantId],
    )
    res.status(204).end()
  } catch (err) { next(err) }
})

router.use('/locations', crudRouter({ table: 'stock_locations',   orderBy: 'name',      searchColumns: ['name', 'code'] }))
/**
 * Manual stock movements. Purchases, sales, returns and adjustments create their own
 * movements; here only opening stock, transfers and production can be entered, and each
 * one changes the product's stock in the same transaction. Movements are an audit trail:
 * they can't be edited or deleted (post a counter-movement or an adjustment instead).
 */
const MANUAL_IN  = ['Opening Stock', 'Transfer In', 'Production In']
const MANUAL_OUT = ['Transfer Out', 'Production Out']

router.post('/movements', async (req: Request, res: Response, next) => {
  try {
    if (!WRITE_ROLES.includes(req.user!.role)) { res.status(403).json({ error: 'Insufficient permissions' }); return }
    const tenantId = req.user!.tenantId
    const b = req.body as Record<string, unknown>
    const type = String(b.type ?? '')
    if (![...MANUAL_IN, ...MANUAL_OUT].includes(type)) {
      throw new RuleError(`"${type}" movements come from their documents (GRN, invoice, delivery, adjustment). Choose Opening Stock, Transfer or Production.`)
    }
    const qty = Number(b.qty)
    if (!(qty > 0)) throw new RuleError('Quantity must be more than zero.')
    const date = sqlDate(b.date)
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new RuleError('Date is missing or not valid.')
    const { rows: prod } = await pool.query('SELECT id, code, name, unit, type, purchase_price FROM products WHERE id = $1 AND tenant_id = $2 AND deleted_at IS NULL', [b.productId ?? b.product_id, tenantId])
    const p = prod[0]
    if (!p) throw new RuleError('Choose a product.')
    if (p.type === 'Service') throw new RuleError(`${p.name} is a service — services don't hold stock.`)
    const unitCost = Number(b.unitCost ?? b.unit_cost ?? p.purchase_price) || 0
    const client = await pool.connect()
    try {
      await client.query('BEGIN')
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`stock_movements:${tenantId}`])
      // Highest existing number + 1 (deleted rows and every branch included) — a count would repeat numbers
      const movNo = await nextDocNo(client, 'stock_movements', 'mov_no', tenantId, null, 'MOV-', 5)
      const { rows: [mov] } = await client.query(
        `INSERT INTO stock_movements
           (tenant_id, mov_no, date, type, product_id, product_code, product_name, unit, qty, unit_cost, total_cost,
            from_location_id, to_location_id, reference_no, branch_code, notes)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16) RETURNING *`,
        [tenantId, movNo, date, type, p.id, p.code, p.name, p.unit ?? 'Nos', qty, unitCost,
         Math.round(qty * unitCost * 100) / 100, b.fromLocationId ?? null, b.toLocationId ?? null,
         b.referenceNo ?? '', b.branchCode ?? '', b.notes ?? ''])
      await client.query('UPDATE products SET stock_qty = stock_qty + $1 WHERE id = $2 AND tenant_id = $3',
        [MANUAL_IN.includes(type) ? qty : -qty, p.id, tenantId])
      await client.query('COMMIT')
      res.status(201).json(toCamel(mov))
    } catch (err) { await client.query('ROLLBACK').catch(() => {}); throw err } finally { client.release() }
  } catch (err) { next(err) }
})

const movementsLocked = (_req: Request, res: Response) => {
  res.status(400).json({ error: 'Stock movements can\'t be edited or deleted. Post a counter-movement or a stock adjustment instead.' })
}
router.put('/movements/:id', movementsLocked)
router.patch('/movements/:id', movementsLocked)
router.delete('/movements/:id', movementsLocked)
router.use('/movements', crudRouter({ table: 'stock_movements',   orderBy: 'date DESC', searchColumns: ['mov_no'] }))
router.use('/zones',     crudRouter({ table: 'warehouse_zones',   orderBy: 'name',      searchColumns: ['code', 'name'] }))
router.use('/aisles',    crudRouter({ table: 'warehouse_aisles',  orderBy: 'name',      searchColumns: ['code', 'name'] }))
router.use('/racks',     crudRouter({ table: 'warehouse_racks',   orderBy: 'name',      searchColumns: ['code', 'name'] }))
router.use('/bins',      crudRouter({ table: 'warehouse_bins',    orderBy: 'name',      searchColumns: ['code', 'name'] }))
// /adjustments handled above — no crudRouter

export default router
