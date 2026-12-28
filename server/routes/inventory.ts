import { Router } from 'express'
import type { Request, Response } from 'express'
import pool from '../db.js'
import { crudRouter } from '../lib/crud.js'
import { authenticate } from '../middleware/auth.js'
import { toCamel } from '../lib/transform.js'
import type { PoolClient } from 'pg'
import { accountFor, postVoucher, postOpeningStock, round2 } from '../lib/sales-effects.js'
import { RuleError, sqlDate, nextDocNo, assertDate } from '../lib/sales-rules.js'

const router = Router()
router.use(authenticate)

const WRITE_ROLES = ['Super Admin', 'Admin', 'Finance Manager', 'Branch Accountant']
const SUPER_ADMIN = 'Super Admin'
const ADJ_REASONS = ['Physical Count', 'Damage / Expiry', 'Theft / Loss', 'Correction', 'Opening Balance', 'Other']

/**
 * Which way each movement type moves a product's stock. Stock only ever changes through a
 * movement (products.ts ignores stock on edit), so a product's stock on any date is its current
 * stock less the movements dated after it.
 */
const STOCK_IN  = ['Purchase Receipt', 'Opening Stock', 'Adjustment In', 'Transfer In', 'Production In', 'Sales Return']
const STOCK_OUT = ['Sales Delivery', 'Adjustment Out', 'Transfer Out', 'Production Out', 'Purchase Return']

/** Serialises stock changes of one organisation (also taken by manual movements and production) */
const lockStock = (client: PoolClient, tenantId: number) =>
  client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`stock_movements:${tenantId}`])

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

type AdjItem = { productId: number; physicalQty: number; unitCost: number }

/**
 * Adjustment lines: each a stocked product of this organisation, listed once, with a
 * non-negative physical count. Product code / name / unit come from the product itself.
 */
async function checkAdjItems(client: Pick<PoolClient, 'query'>, tenantId: number, raw: unknown): Promise<AdjItem[]> {
  const items = Array.isArray(raw) ? raw as Record<string, unknown>[] : []
  if (items.length === 0) throw new RuleError('Add at least one product to the adjustment.')
  const ids = items.map((it, n) => {
    const id = Number(it.productId ?? it.product_id)
    if (!id) throw new RuleError(`Line ${n + 1}: product is missing.`)
    return id
  })
  const { rows } = await client.query('SELECT id, name, type FROM products WHERE tenant_id = $1 AND id = ANY($2) AND deleted_at IS NULL', [tenantId, ids])
  const byId = new Map(rows.map(r => [Number(r.id), r]))
  const seen = new Set<number>()
  return items.map((it, n) => {
    const p = byId.get(ids[n])
    if (!p) throw new RuleError(`Line ${n + 1} (${it.productName ?? ''}): the product no longer exists.`)
    if (p.type === 'Service') throw new RuleError(`${p.name} is a service — services don't hold stock.`)
    if (seen.has(p.id)) throw new RuleError(`${p.name} is listed twice — count it on one line.`)
    seen.add(p.id)
    const phys = Number(it.physicalQty ?? it.physical_qty)
    if (!(phys >= 0)) throw new RuleError(`${p.name}: physical quantity can't be negative.`)
    const cost = Number(it.unitCost ?? it.unit_cost ?? 0)
    return { productId: p.id, physicalQty: phys, unitCost: cost > 0 ? cost : 0 }
  })
}

async function insertItems(client: Pick<PoolClient, 'query'>, adjId: number, items: AdjItem[]) {
  for (const [idx, it] of items.entries()) {
    await client.query(
      `INSERT INTO stock_adjustment_items
         (adj_id, product_id, product_code, product_name, unit, system_qty, physical_qty, unit_cost, sort_order)
       SELECT $1, p.id, p.code, p.name, COALESCE(p.unit, 'Nos'), 0, $3, $4, $5 FROM products p WHERE p.id = $2`,
      [adjId, it.productId, it.physicalQty, it.unitCost, idx])
  }
}

/**
 * Count the adjustment against the books: each line's system quantity becomes the product's stock
 * on the adjustment date (sales, receipts … after that date are not part of the count), a line
 * without a cost takes the product's purchase price, and the total variance is updated.
 * Run when a draft is saved and again just before posting, so a draft posted days later is still right.
 */
async function countAgainstStock(client: Pick<PoolClient, 'query'>, tenantId: number, adjId: number) {
  await client.query(
    `UPDATE stock_adjustment_items i SET
        system_qty = p.stock_qty - COALESCE((
          SELECT SUM(CASE WHEN m.type = ANY($3) THEN m.qty WHEN m.type = ANY($4) THEN -m.qty ELSE 0 END)
            FROM stock_movements m
           WHERE m.tenant_id = $2 AND m.product_id = p.id AND m.date > a.date), 0),
        unit_cost = CASE WHEN i.unit_cost > 0 THEN i.unit_cost ELSE COALESCE(p.purchase_price, 0) END
       FROM stock_adjustments a, products p
      WHERE i.adj_id = $1 AND a.id = i.adj_id AND p.id = i.product_id AND p.tenant_id = $2`,
    [adjId, tenantId, STOCK_IN, STOCK_OUT])
  await client.query(
    `UPDATE stock_adjustments SET total_variance_cost = COALESCE((SELECT SUM(variance_cost) FROM stock_adjustment_items WHERE adj_id = $1), 0)
      WHERE id = $1`, [adjId])
}

/** The location named, if it is this organisation's; else its first active one (a "Main Store" is set up if there is none) */
async function adjLocation(client: Pick<PoolClient, 'query'>, tenantId: number, wanted: unknown): Promise<number> {
  if (wanted) {
    const { rows } = await client.query('SELECT id FROM stock_locations WHERE id = $1 AND tenant_id = $2', [wanted, tenantId])
    if (!rows[0]) throw new RuleError('The chosen stock location no longer exists.')
    return rows[0].id
  }
  const { rows } = await client.query(`SELECT id FROM stock_locations WHERE tenant_id = $1 AND status = 'Active' ORDER BY id LIMIT 1`, [tenantId])
  if (rows[0]) return rows[0].id
  const { rows: [loc] } = await client.query(
    `INSERT INTO stock_locations (tenant_id, code, name, type, address, status) VALUES ($1, 'MAIN', 'Main Store', 'Store', '', 'Active')
     ON CONFLICT (tenant_id, code) DO UPDATE SET status = 'Active' RETURNING id`, [tenantId])
  return loc.id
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
  await lockStock(client, tenantId)
  await countAgainstStock(client, tenantId, adjId)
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

/** Header fields shared by create and update */
function adjHeader(b: Record<string, unknown>) {
  const reason = String(b.reason ?? '').trim() || 'Physical Count'
  if (!ADJ_REASONS.includes(reason)) throw new RuleError(`Reason must be one of: ${ADJ_REASONS.join(', ')}.`)
  return { date: assertDate('Adjustment date', b.date), reason, notes: String(b.notes ?? ''), branchCode: String(b.branchCode ?? b.branch_code ?? '') }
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
    const status = String(b.status ?? 'Draft')
    if (!['Draft', 'Posted'].includes(status)) throw new RuleError(`A new adjustment can't start as ${status}.`)
    const h = adjHeader(b)
    const client = await pool.connect()
    try {
      await client.query('BEGIN')
      const items = await checkAdjItems(client, tenantId, b.items)
      const locationId = await adjLocation(client, tenantId, b.locationId ?? b.location_id)
      const adjNo = await nextDocNo(client, 'stock_adjustments', 'adj_no', tenantId, b.adjNo ?? b.adj_no, 'ADJ-', 5)
      const { rows: [adj] } = await client.query(
        `INSERT INTO stock_adjustments
           (tenant_id, adj_no, date, location_id, reason, status, total_variance_cost, approved_by, notes, branch_code)
         VALUES ($1,$2,$3,$4,$5,$6,0,$7,$8,$9) RETURNING id`,
        [tenantId, adjNo, h.date, locationId, h.reason, status, status === 'Posted' ? req.user!.email : null, h.notes, h.branchCode])
      await insertItems(client, adj.id as number, items)
      await countAgainstStock(client, tenantId, adj.id as number)
      if (status === 'Posted') await postAdjustmentEffects(client, tenantId, adj.id as number)
      await client.query('COMMIT')
      res.status(201).json(await fetchAdj(adj.id as number))
    } catch (err) { await client.query('ROLLBACK').catch(() => {}); throw err } finally { client.release() }
  } catch (err) { next(err) }
})

/** PUT /adjustments/:id — edit a draft, or move it to Posted / Rejected */
router.put('/adjustments/:id', async (req: Request, res: Response, next) => {
  try {
    if (!WRITE_ROLES.includes(req.user!.role)) { res.status(403).json({ error: 'Insufficient permissions' }); return }
    const id = Number(req.params.id)
    const isSuperAdmin = req.user!.role === SUPER_ADMIN
    const b = req.body as Record<string, unknown>
    const status = String(b.status ?? 'Draft')
    if (!['Draft', 'Posted', 'Rejected'].includes(status)) throw new RuleError('Invalid adjustment status.')
    const client = await pool.connect()
    try {
      await client.query('BEGIN')
      const { rows: [prev] } = await client.query('SELECT status, tenant_id FROM stock_adjustments WHERE id = $1 FOR UPDATE', [id])
      if (!prev || (!isSuperAdmin && prev.tenant_id !== req.user!.tenantId)) { await client.query('ROLLBACK'); res.status(404).json({ error: 'Not found' }); return }
      if (prev.status !== 'Draft') throw new RuleError(`This adjustment is already ${prev.status} and can't be changed.`)
      const tenantId = prev.tenant_id as number
      const h = adjHeader(b)
      const items = await checkAdjItems(client, tenantId, b.items)
      const locationId = await adjLocation(client, tenantId, b.locationId ?? b.location_id)
      await client.query(
        `UPDATE stock_adjustments SET date=$2, location_id=$3, reason=$4, status=$5, approved_by=$6, notes=$7, branch_code=$8 WHERE id=$1`,
        [id, h.date, locationId, h.reason, status, status === 'Posted' ? req.user!.email : null, h.notes, h.branchCode])
      await client.query('DELETE FROM stock_adjustment_items WHERE adj_id=$1', [id])
      await insertItems(client, id, items)
      await countAgainstStock(client, tenantId, id)
      if (status === 'Posted') await postAdjustmentEffects(client, tenantId, id)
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
    const { rows: cur } = await pool.query('SELECT status, tenant_id FROM stock_adjustments WHERE id = $1', [id])
    if (!cur[0] || (!isSuperAdmin && cur[0].tenant_id !== req.user!.tenantId)) { res.status(404).json({ error: 'Not found' }); return }
    if (cur[0].status === 'Posted') throw new RuleError('A posted adjustment has changed stock and accounts and can\'t be deleted.')
    await pool.query('DELETE FROM stock_adjustments WHERE id=$1', [id])
    res.status(204).end()
  } catch (err) { next(err) }
})

/**
 * Every stock is in a bin (migration 0121): a bin that has held stock, or is a location's default bin, can't be
 * deleted — nor the location, zone, aisle or rack it is in. Move the stock to another bin first.
 */
const BIN_OF: Record<string, string> = { locations: 'z.location_id', zones: 'z.id', aisles: 'a.id', racks: 'r.id', bins: 'b.id' }
for (const part of Object.keys(BIN_OF)) {
  router.delete(`/${part}/:id`, async (req: Request, res: Response, next) => {
    try {
      const { rows: [hit] } = await pool.query(
        `SELECT b.name, b.is_default FROM warehouse_bins b JOIN warehouse_racks r ON r.id = b.rack_id
           JOIN warehouse_aisles a ON a.id = r.aisle_id JOIN warehouse_zones z ON z.id = a.zone_id
          WHERE b.tenant_id = $1 AND ${BIN_OF[part]} = $2 AND (b.is_default OR EXISTS (SELECT 1 FROM stock_movements m WHERE m.bin_id = b.id))
          ORDER BY b.is_default DESC LIMIT 1`, [req.user!.tenantId, Number(req.params.id)])
      if (hit) {
        const what = part === 'bins' ? hit.name : `It has ${hit.name}, which`
        throw new RuleError(hit.is_default
          ? `${what} is where stock is kept when no bin is chosen — it can't be deleted.`
          : `${what} holds stock (it has stock movements) — move the stock to another bin first.`)
      }
      next()
    } catch (err) { next(err) }
  })
}

/** GET /bins/paths — every bin with where it is: "Main Store › Main Zone › Main Aisle › Main Rack › Main Bin" */
router.get('/bins/paths', async (req: Request, res: Response, next) => {
  try {
    const { rows } = await pool.query(
      `SELECT b.id, b.code, b.name, b.is_default, b.capacity, b.status, z.location_id,
              CONCAT_WS(' › ', l.name, z.name, a.name, r.name, b.name) AS path
         FROM warehouse_bins b JOIN warehouse_racks r ON r.id = b.rack_id JOIN warehouse_aisles a ON a.id = r.aisle_id
         JOIN warehouse_zones z ON z.id = a.zone_id JOIN stock_locations l ON l.id = z.location_id
        WHERE b.tenant_id = $1 ORDER BY b.is_default DESC, path`, [req.user!.tenantId])
    res.json(rows.map(toCamel))
  } catch (err) { next(err) }
})

router.use('/locations', crudRouter({ table: 'stock_locations',   orderBy: 'name',      searchColumns: ['name', 'code'] }))
/**
 * Manual stock movements. Purchases, sales, returns and adjustments create their own
 * movements; here only opening stock, transfers and production can be entered, and each
 * one changes the product's stock in the same transaction. Movements are an audit trail:
 * they can't be edited or deleted (post a counter-movement or an adjustment instead).
 *
 * A 'Transfer' moves goods between two locations, or two bins of one: it is recorded as a Transfer Out from
 * one and a Transfer In to the other, so the product's total stock does not change. A bin names its location;
 * a movement given no bin goes to the product's home bin / comes from where the goods are (migration 0121).
 */
const MANUAL_IN  = ['Opening Stock', 'Transfer In', 'Production In']
const MANUAL_OUT = ['Transfer Out', 'Production Out']

router.post('/movements', async (req: Request, res: Response, next) => {
  try {
    if (!WRITE_ROLES.includes(req.user!.role)) { res.status(403).json({ error: 'Insufficient permissions' }); return }
    const tenantId = req.user!.tenantId
    const b = req.body as Record<string, unknown>
    const type = String(b.type ?? '')
    if (![...MANUAL_IN, ...MANUAL_OUT, 'Transfer'].includes(type)) {
      throw new RuleError(`"${type}" movements come from their documents (GRN, invoice, delivery, credit / debit note, adjustment). Choose Opening Stock, Transfer or Production.`)
    }
    const qty = Number(b.qty)
    if (!(qty > 0)) throw new RuleError('Quantity must be more than zero.')
    const date = assertDate('Movement date', b.date)
    const unitCostIn = Number(b.unitCost ?? b.unit_cost)
    if (unitCostIn < 0) throw new RuleError('Unit cost can\'t be negative.')
    let fromLoc = Number(b.fromLocationId ?? b.from_location_id) || null
    let toLoc   = Number(b.toLocationId ?? b.to_location_id) || null
    const fromBin = Number(b.fromBinId ?? b.from_bin_id) || null
    const toBin   = Number(b.toBinId ?? b.to_bin_id) || null
    // A bin is in a location: it names the location the goods leave from / go to
    const binLocation = async (bin: number, loc: number | null, side: string) => {
      const { rows: [r] } = await pool.query(
        `SELECT z.location_id FROM warehouse_bins b JOIN warehouse_racks r ON r.id = b.rack_id JOIN warehouse_aisles a ON a.id = r.aisle_id
           JOIN warehouse_zones z ON z.id = a.zone_id WHERE b.id = $1 AND b.tenant_id = $2`, [bin, tenantId])
      if (!r) throw new RuleError('A chosen bin no longer exists.')
      if (loc && Number(r.location_id) !== loc) throw new RuleError(`The bin the goods ${side} is not in that location.`)
      return Number(r.location_id)
    }
    if (fromBin) fromLoc = await binLocation(fromBin, fromLoc, 'leave from')
    if (toBin) toLoc = await binLocation(toBin, toLoc, 'go to')
    if (type === 'Transfer') {
      if (!fromLoc || !toLoc) throw new RuleError('Choose the location the goods leave and the one they go to.')
      if (fromLoc === toLoc && (!fromBin || !toBin || fromBin === toBin)) throw new RuleError('Choose two different locations, or two different bins, for a transfer.')
    }
    const locIds = [fromLoc, toLoc].filter(Boolean)
    if (locIds.length) {
      const { rows } = await pool.query('SELECT id FROM stock_locations WHERE tenant_id = $1 AND id = ANY($2)', [tenantId, locIds])
      if (rows.length !== new Set(locIds).size) throw new RuleError('A chosen stock location no longer exists.')
    }
    const { rows: prod } = await pool.query('SELECT id, code, name, unit, type, purchase_price FROM products WHERE id = $1 AND tenant_id = $2 AND deleted_at IS NULL', [b.productId ?? b.product_id, tenantId])
    const p = prod[0]
    if (!p) throw new RuleError('Choose a product.')
    if (p.type === 'Service') throw new RuleError(`${p.name} is a service — services don't hold stock.`)
    const unitCost = unitCostIn > 0 ? unitCostIn : Number(p.purchase_price) || 0
    // A transfer is two legs that cancel out; anything else is one movement
    const legs = type === 'Transfer'
      ? [{ type: 'Transfer Out', from: fromLoc, to: null, bin: fromBin }, { type: 'Transfer In', from: null, to: toLoc, bin: toBin }]
      : [{ type, from: fromLoc, to: toLoc, bin: MANUAL_IN.includes(type) ? toBin : fromBin }]
    const client = await pool.connect()
    try {
      await client.query('BEGIN')
      await lockStock(client, tenantId)
      const saved = []
      for (const leg of legs) {
        // Highest existing number + 1 (deleted rows and every branch included) — a count would repeat numbers
        const movNo = await nextDocNo(client, 'stock_movements', 'mov_no', tenantId, null, 'MOV-', 5)
        const { rows: [mov] } = await client.query(
          `INSERT INTO stock_movements
             (tenant_id, mov_no, date, type, product_id, product_code, product_name, unit, qty, unit_cost, total_cost,
              from_location_id, to_location_id, reference_no, branch_code, notes, bin_id)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17) RETURNING *`,
          [tenantId, movNo, date, leg.type, p.id, p.code, p.name, p.unit ?? 'Nos', qty, unitCost,
           round2(qty * unitCost), leg.from, leg.to, b.referenceNo ?? '', b.branchCode ?? '', b.notes ?? '', leg.bin])
        saved.push(mov)
        // Opening stock is value the business starts with: into the books too (DR Stock in Hand, CR Opening Balance Equity)
        if (leg.type === 'Opening Stock') await postOpeningStock(client, tenantId, movNo, date, String(b.branchCode ?? ''), qty * unitCost, `${p.code} ${p.name}`)
      }
      if (type !== 'Transfer') {
        await client.query('UPDATE products SET stock_qty = stock_qty + $1 WHERE id = $2 AND tenant_id = $3',
          [MANUAL_IN.includes(type) ? qty : -qty, p.id, tenantId])
      }
      await client.query('COMMIT')
      res.status(201).json({ ...toCamel(saved[0]), movNo: saved.map(m => m.mov_no).join(' / ') })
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
