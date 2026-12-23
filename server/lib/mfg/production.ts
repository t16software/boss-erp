/**
 * Manufacturing engine — bills of materials, work orders, production costing and MRP planning.
 *
 *   Release      materials snapshot from the BOM (scaled to the order, + scrap %), job cards from the routing
 *   Issue        'Production Out' per material at its current cost      → WOI-… Dr Work in Progress / Cr Inventory
 *   Complete     'Production In' for good output (+ by-products, + unused material returned)
 *                cost = materials issued − returned + labour (job-card hours × centre rate) + overhead %
 *                                                                        → WOC-… Dr Inventory / Cr WIP, Cr Overheads Absorbed
 *                the finished product's cost becomes the actual cost per good unit (used for COGS on sale)
 *   Cancel       issued material goes back to stock; issue vouchers are reversed (REV-…)
 *   MRP          demand (accepted quotations + reorder levels + open orders' materials) netted against stock,
 *                open work orders and open purchase orders, BOMs exploded level by level → make / buy suggestions
 */
import type { PoolClient } from 'pg'
import { RuleError, nextDocNo, reverseVoucher } from '../sales-rules.js'
import { accountFor } from '../sales-effects.js'
import { checkPostable, insertLines, voucherNoTaken, type JournalLine } from '../journal.js'

type Q = Pick<PoolClient, 'query'>
type J = Record<string, any>   // eslint-disable-line @typescript-eslint/no-explicit-any
const r2 = (n: number) => Math.round(n * 100) / 100
const r4 = (n: number) => Math.round(n * 10000) / 10000
const num = (v: unknown) => Number(v) || 0

// ── BOM ─────────────────────────────────────────────────────────────────────────
export async function bomDetail(db: Q, tenantId: number, bomId: number) {
  const { rows: [b] } = await db.query(
    `SELECT b.*, p.code AS product_code, p.name AS product_name, p.unit AS product_unit FROM boms b JOIN products p ON p.id = b.product_id WHERE b.tenant_id = $1 AND b.id = $2`, [tenantId, bomId])
  if (!b) return null
  const { rows: lines } = await db.query(
    `SELECT l.*, p.code, p.name, p.unit, p.type, p.purchase_price, p.stock_qty FROM bom_lines l JOIN products p ON p.id = l.product_id WHERE l.bom_id = $1 ORDER BY l.kind, l.sort_order, l.id`, [bomId])
  const { rows: ops } = await db.query(
    `SELECT o.*, w.code AS wc_code, w.name AS wc_name, w.cost_per_hour FROM bom_operations o JOIN work_centres w ON w.id = o.work_centre_id WHERE o.bom_id = $1 ORDER BY o.seq, o.id`, [bomId])
  return { bom: b, lines, ops }
}

/** The BOM used to make a product: its default active one */
export async function defaultBom(db: Q, tenantId: number, productId: number) {
  const { rows } = await db.query(`SELECT id FROM boms WHERE tenant_id = $1 AND product_id = $2 AND status = 'Active' ORDER BY is_default DESC, version DESC LIMIT 1`, [tenantId, productId])
  return rows[0]?.id as number | undefined
}

/**
 * Standard cost of one unit from a BOM: components (their own BOM cost if they are made here,
 * else their current cost) incl. scrap, routing labour (setup spread over the batch), overhead %
 * on materials, less by-products.
 */
export async function rollupCost(db: Q, tenantId: number, bomId: number, seen: Set<number> = new Set()): Promise<{ material: number; labour: number; overhead: number; byproduct: number; perUnit: number }> {
  if (seen.has(bomId)) throw new RuleError('This bill of materials uses itself (directly or through a sub-assembly).')
  seen.add(bomId)
  const d = await bomDetail(db, tenantId, bomId)
  if (!d) return { material: 0, labour: 0, overhead: 0, byproduct: 0, perUnit: 0 }
  const out = num(d.bom.output_qty) || 1
  let material = 0, byproduct = 0
  for (const l of d.lines) {
    const qty = num(l.qty) * (l.kind === 'component' ? 1 + num(l.scrap_pct) / 100 : 1)
    let cost = num(l.purchase_price)
    if (l.kind === 'component') {
      const sub = await defaultBom(db, tenantId, l.product_id)
      if (sub) cost = (await rollupCost(db, tenantId, sub, new Set(seen))).perUnit || cost
      material += qty * cost
    } else byproduct += qty * cost
  }
  const labour = d.ops.reduce((s, o) => s + (num(o.setup_hours) + num(o.hours_per_unit) * out) * num(o.cost_per_hour), 0)
  const overhead = material * num(d.bom.overhead_pct) / 100
  return { material: r2(material / out), labour: r2(labour / out), overhead: r2(overhead / out), byproduct: r2(byproduct / out), perUnit: r2((material + labour + overhead - byproduct) / out) }
}

// ── Stock & ledger helpers ──────────────────────────────────────────────────────
async function move(c: PoolClient, tenantId: number, o: { type: 'Production In' | 'Production Out'; productId: number; qty: number; unitCost: number; ref: string; date: string; notes: string }) {
  const { rows: [p] } = await c.query('SELECT id, code, name, unit, type FROM products WHERE tenant_id = $1 AND id = $2', [tenantId, o.productId])
  if (!p || p.type === 'Service') return
  await c.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`stock_movements:${tenantId}`])
  const { rows: [n] } = await c.query('SELECT COUNT(*)::int + 1 AS n FROM stock_movements WHERE tenant_id = $1 AND reference_no = $2', [tenantId, o.ref])
  await c.query(
    `INSERT INTO stock_movements (tenant_id, mov_no, date, type, product_id, product_code, product_name, unit, qty, unit_cost, total_cost, reference_no, notes)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
    [tenantId, `${o.ref}-${o.type === 'Production In' ? 'IN' : 'OUT'}-${n.n}`.slice(0, 40), o.date, o.type, p.id, p.code, p.name, p.unit ?? 'Nos',
     r4(o.qty), r2(o.unitCost), r2(o.qty * o.unitCost), o.ref, o.notes])
  await c.query('UPDATE products SET stock_qty = stock_qty + $1 WHERE id = $2 AND tenant_id = $3', [o.type === 'Production In' ? r4(o.qty) : -r4(o.qty), p.id, tenantId])
}
async function freeVoucherNo(c: PoolClient, tenantId: number, base: string) {
  for (let i = 1; i < 99; i++) { const no = i === 1 ? base : `${base}-${i}`; if (!(await voucherNoTaken(c, tenantId, no))) return no }
  throw new RuleError('Could not find a free voucher number.')
}
async function post(c: PoolClient, tenantId: number, base: string, date: string, lines: JournalLine[]) {
  const clean = lines.filter(l => l.debit > 0.004 || l.credit > 0.004).map(l => ({ ...l, debit: r2(l.debit), credit: r2(l.credit) }))
  if (clean.length < 2) return null
  await checkPostable(tenantId, date, clean, c)
  const no = await freeVoucherNo(c, tenantId, base)
  await insertLines(c, tenantId, no, date, clean)
  return no
}

// ── Work orders ─────────────────────────────────────────────────────────────────
async function lockWo(c: PoolClient, tenantId: number, woId: number) {
  const { rows: [wo] } = await c.query('SELECT * FROM work_orders WHERE tenant_id = $1 AND id = $2 FOR UPDATE', [tenantId, woId])
  if (!wo) throw new RuleError('Work order not found.')
  return wo
}

/** Materials and job cards from the BOM, scaled to the order quantity */
async function snapshot(c: PoolClient, tenantId: number, woId: number, bomId: number, qty: number) {
  const d = await bomDetail(c, tenantId, bomId)
  if (!d) throw new RuleError('Bill of materials not found.')
  const scale = qty / (num(d.bom.output_qty) || 1)
  await c.query('DELETE FROM work_order_materials WHERE work_order_id = $1', [woId])
  await c.query('DELETE FROM work_order_ops WHERE work_order_id = $1', [woId])
  let i = 0
  for (const l of d.lines) {
    const need = num(l.qty) * scale * (l.kind === 'component' ? 1 + num(l.scrap_pct) / 100 : 1)
    await c.query('INSERT INTO work_order_materials (work_order_id, kind, product_id, qty_required, unit_cost, sort_order) VALUES ($1,$2,$3,$4,$5,$6)',
      [woId, l.kind, l.product_id, r4(need), num(l.purchase_price), i++])
  }
  for (const o of d.ops) {
    await c.query('INSERT INTO work_order_ops (work_order_id, seq, name, work_centre_id, planned_hours, cost_per_hour) VALUES ($1,$2,$3,$4,$5,$6)',
      [woId, o.seq, o.name, o.work_centre_id, r2(num(o.setup_hours) + num(o.hours_per_unit) * qty), num(o.cost_per_hour)])
  }
  await c.query('UPDATE work_orders SET overhead_pct = $2 WHERE id = $1', [woId, num(d.bom.overhead_pct)])
}

export async function createWorkOrder(c: PoolClient, tenantId: number, o: { productId: number; bomId?: number | null; qty: number; plannedStart?: string | null; plannedEnd?: string | null; priority?: string; source?: string; reference?: string; notes?: string; by: string; woNo?: string }) {
  if (!(o.qty > 0)) throw new RuleError('Enter the quantity to make.')
  const bomId = o.bomId || await defaultBom(c, tenantId, o.productId)
  if (!bomId) throw new RuleError('This product has no active bill of materials — create one first.')
  const { rows: [b] } = await c.query(`SELECT product_id, status FROM boms WHERE tenant_id = $1 AND id = $2`, [tenantId, bomId])
  if (!b || b.product_id !== o.productId) throw new RuleError('That bill of materials is for another product.')
  if (b.status === 'Archived') throw new RuleError('That bill of materials is archived.')
  const woNo = await nextDocNo(c, 'work_orders', 'wo_no', tenantId, o.woNo, 'WO-')
  const { rows: [wo] } = await c.query(
    `INSERT INTO work_orders (tenant_id, wo_no, product_id, bom_id, qty_planned, planned_start, planned_end, priority, source, reference, notes, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING *`,
    [tenantId, woNo, o.productId, bomId, r4(o.qty), o.plannedStart || null, o.plannedEnd || null, ['Low', 'Normal', 'High', 'Urgent'].includes(o.priority ?? '') ? o.priority : 'Normal',
     (o.source ?? 'Manual').slice(0, 20), (o.reference ?? '').slice(0, 80), (o.notes ?? '').slice(0, 2000), o.by])
  await snapshot(c, tenantId, wo.id, bomId, num(wo.qty_planned))
  return wo
}

/** Change quantity / dates while still Planned (materials and job cards follow) */
export async function updatePlanned(c: PoolClient, tenantId: number, woId: number, o: { qty?: number; plannedStart?: string | null; plannedEnd?: string | null; priority?: string; notes?: string; reference?: string }) {
  const wo = await lockWo(c, tenantId, woId)
  if (!['Planned', 'Released'].includes(wo.status)) throw new RuleError('Only a planned or released order can be changed.')
  const qty = o.qty !== undefined ? num(o.qty) : num(wo.qty_planned)
  if (!(qty > 0)) throw new RuleError('Enter the quantity to make.')
  await c.query(`UPDATE work_orders SET qty_planned = $2, planned_start = $3, planned_end = $4, priority = $5, notes = $6, reference = $7 WHERE id = $1`,
    [woId, r4(qty), o.plannedStart === undefined ? wo.planned_start : o.plannedStart || null, o.plannedEnd === undefined ? wo.planned_end : o.plannedEnd || null,
     ['Low', 'Normal', 'High', 'Urgent'].includes(o.priority ?? '') ? o.priority : wo.priority, o.notes ?? wo.notes, (o.reference ?? wo.reference).slice(0, 80)])
  if (qty !== num(wo.qty_planned)) await snapshot(c, tenantId, woId, wo.bom_id, qty)
}

export async function releaseWorkOrder(c: PoolClient, tenantId: number, woId: number) {
  const wo = await lockWo(c, tenantId, woId)
  if (wo.status !== 'Planned') throw new RuleError(`This order is already ${wo.status.toLowerCase()}.`)
  await c.query(`UPDATE work_orders SET status = 'Released' WHERE id = $1`, [woId])
}

/** Issue materials to the shop floor (default: everything still to issue). Repeatable for extra issues. */
export async function issueMaterials(c: PoolClient, tenantId: number, woId: number, o: { date: string; lines?: { materialId: number; qty: number }[] }) {
  const wo = await lockWo(c, tenantId, woId)
  if (!['Planned', 'Released', 'In Progress'].includes(wo.status)) throw new RuleError(`Materials can't be issued to a ${wo.status.toLowerCase()} order.`)
  const { rows: mats } = await c.query(`SELECT m.*, p.purchase_price, p.name FROM work_order_materials m JOIN products p ON p.id = m.product_id WHERE m.work_order_id = $1 AND m.kind = 'component' ORDER BY m.sort_order`, [woId])
  const want = new Map((o.lines ?? []).map(l => [Number(l.materialId), num(l.qty)]))
  let total = 0, any = false
  for (const m of mats) {
    const qty = r4(o.lines ? (want.get(m.id) ?? 0) : Math.max(0, num(m.qty_required) - num(m.qty_issued)))
    if (qty < 0) throw new RuleError('Quantities can\'t be negative.')
    if (!qty) continue
    any = true
    const cost = num(m.purchase_price)
    await move(c, tenantId, { type: 'Production Out', productId: m.product_id, qty, unitCost: cost, ref: wo.wo_no, date: o.date, notes: `Issued to ${wo.wo_no}` })
    // Weighted cost of everything issued so far, so returns and costing use the right price
    const issued = num(m.qty_issued) + qty
    const avg = issued ? (num(m.qty_issued) * num(m.unit_cost) + qty * cost) / issued : cost
    await c.query('UPDATE work_order_materials SET qty_issued = $2, unit_cost = $3 WHERE id = $1', [m.id, r4(issued), r2(avg)])   // cost in paise (quantities keep 4 decimals)
    total += qty * cost
  }
  if (!any) throw new RuleError('Nothing to issue — all materials are already issued.')
  const voucher = await post(c, tenantId, `WOI-${wo.wo_no}`, o.date, [
    { coaCode: await accountFor(c, tenantId, 'wip'), debit: total, credit: 0, narration: `Materials issued — ${wo.wo_no}` },
    { coaCode: await accountFor(c, tenantId, 'inventory'), debit: 0, credit: total, narration: `Materials issued — ${wo.wo_no}` },
  ])
  await c.query(`UPDATE work_orders SET status = 'In Progress', started_at = COALESCE(started_at, $2::date), material_cost = material_cost + $3,
                   vouchers = CASE WHEN $4::text IS NULL THEN vouchers ELSE array_append(vouchers, $4::text) END WHERE id = $1`, [woId, o.date, r2(total), voucher])
  return { issuedValue: r2(total), voucher }
}

export async function updateOperation(c: PoolClient, tenantId: number, opId: number, o: { status?: string; actualHours?: number | null; operator?: string }) {
  const { rows: [op] } = await c.query(`SELECT o.*, w.status AS wo_status FROM work_order_ops o JOIN work_orders w ON w.id = o.work_order_id WHERE o.id = $1 AND w.tenant_id = $2`, [opId, tenantId])
  if (!op) throw new RuleError('Job card not found.')
  if (['Completed', 'Cancelled'].includes(op.wo_status)) throw new RuleError('This work order is closed.')
  const status = ['Pending', 'In Progress', 'Done'].includes(o.status ?? '') ? o.status! : op.status
  const hours = o.actualHours === undefined ? op.actual_hours : o.actualHours === null ? null : num(o.actualHours)
  if (hours !== null && (hours < 0 || hours > 10000)) throw new RuleError('Hours are not valid.')
  await c.query(`UPDATE work_order_ops SET status = $2::varchar, actual_hours = $3::numeric, operator = $4::varchar,
                   started_at = CASE WHEN $2::varchar <> 'Pending' THEN COALESCE(started_at, NOW()) ELSE started_at END,
                   done_at = CASE WHEN $2::varchar = 'Done' THEN COALESCE(done_at, NOW()) ELSE NULL END WHERE id = $1`,
    [opId, status, hours, (o.operator ?? op.operator).slice(0, 120)])
}

/** Finish the order: good output into stock at actual cost, by-products, unused material back */
export async function completeWorkOrder(c: PoolClient, tenantId: number, woId: number, o: { date: string; qtyGood: number; qtyRejected?: number; returns?: { materialId: number; qty: number }[] }) {
  const wo = await lockWo(c, tenantId, woId)
  if (wo.status !== 'In Progress') throw new RuleError(wo.status === 'Completed' ? 'This order is already completed.' : 'Issue the materials before completing the order.')
  const good = r4(num(o.qtyGood)), rejected = r4(num(o.qtyRejected))
  if (!(good > 0)) throw new RuleError('Enter the good quantity produced.')
  if (rejected < 0) throw new RuleError('Rejected quantity can\'t be negative.')
  const { rows: mats } = await c.query('SELECT * FROM work_order_materials WHERE work_order_id = $1 ORDER BY sort_order', [woId])
  const { rows: ops } = await c.query('SELECT * FROM work_order_ops WHERE work_order_id = $1', [woId])

  // Unused material back to stock (at its issue cost)
  let returned = 0
  for (const rt of o.returns ?? []) {
    const m = mats.find(x => x.id === Number(rt.materialId) && x.kind === 'component')
    const qty = r4(num(rt.qty))
    if (!m || !qty) continue
    if (qty < 0 || qty > num(m.qty_issued) - num(m.qty_returned) + 1e-9) throw new RuleError('You can\'t return more than was issued.')
    await move(c, tenantId, { type: 'Production In', productId: m.product_id, qty, unitCost: num(m.unit_cost), ref: wo.wo_no, date: o.date, notes: `Returned from ${wo.wo_no}` })
    await c.query('UPDATE work_order_materials SET qty_returned = qty_returned + $2 WHERE id = $1', [m.id, qty])
    returned += qty * num(m.unit_cost)
  }
  const material = r2(num(wo.material_cost) - returned)
  // Labour: actual job-card hours where entered, else planned
  const labour = r2(ops.reduce((s, x) => s + num(x.actual_hours ?? x.planned_hours) * num(x.cost_per_hour), 0))
  const overhead = r2(material * num(wo.overhead_pct) / 100)
  // By-products in proportion to what was actually made
  const share = num(wo.qty_planned) ? (good + rejected) / num(wo.qty_planned) : 1
  let byValue = 0
  for (const m of mats.filter(x => x.kind === 'byproduct')) {
    const qty = r4(num(m.qty_required) * share)
    if (!qty) continue
    const { rows: [p] } = await c.query('SELECT purchase_price FROM products WHERE id = $1', [m.product_id])
    await move(c, tenantId, { type: 'Production In', productId: m.product_id, qty, unitCost: num(p?.purchase_price), ref: wo.wo_no, date: o.date, notes: `By-product of ${wo.wo_no}` })
    await c.query('UPDATE work_order_materials SET qty_issued = $2 WHERE id = $1', [m.id, qty])
    byValue += qty * num(p?.purchase_price)
  }
  byValue = r2(Math.min(byValue, material + labour + overhead))
  const total = r2(material + labour + overhead)
  const fgValue = r2(total - byValue)
  const unit = r2(fgValue / good)   // cost per unit in paise
  await move(c, tenantId, { type: 'Production In', productId: wo.product_id, qty: good, unitCost: unit, ref: wo.wo_no, date: o.date, notes: `Produced on ${wo.wo_no}${rejected ? ` (${rejected} rejected)` : ''}` })
  // The finished product now costs what it took to make (used for COGS on sale)
  await c.query('UPDATE products SET purchase_price = $2 WHERE id = $1', [wo.product_id, r2(unit)])

  const returnVoucher = returned > 0 ? await post(c, tenantId, `WOR-${wo.wo_no}`, o.date, [
    { coaCode: await accountFor(c, tenantId, 'inventory'), debit: returned, credit: 0, narration: `Unused material returned — ${wo.wo_no}` },
    { coaCode: await accountFor(c, tenantId, 'wip'), debit: 0, credit: returned, narration: `Unused material returned — ${wo.wo_no}` },
  ]) : null
  const voucher = await post(c, tenantId, `WOC-${wo.wo_no}`, o.date, [
    { coaCode: await accountFor(c, tenantId, 'inventory'), debit: total, credit: 0, narration: `Production completed — ${wo.wo_no}` },
    { coaCode: await accountFor(c, tenantId, 'wip'), debit: 0, credit: material, narration: `Materials used — ${wo.wo_no}` },
    { coaCode: await accountFor(c, tenantId, 'productionAbsorbed'), debit: 0, credit: r2(labour + overhead), narration: `Labour & overhead absorbed — ${wo.wo_no}` },
  ])
  await c.query(`UPDATE work_orders SET status = 'Completed', completed_at = $2, qty_produced = $3, qty_rejected = $4, material_cost = $5, labour_cost = $6,
                   overhead_cost = $7, byproduct_value = $8, total_cost = $9, unit_cost = $10, vouchers = vouchers || $11::text[] WHERE id = $1`,
    [woId, o.date, good, rejected, material, labour, overhead, byValue, total, unit, [returnVoucher, voucher].filter(Boolean)])
  await c.query(`UPDATE work_order_ops SET status = 'Done', done_at = COALESCE(done_at, NOW()) WHERE work_order_id = $1`, [woId])
  return { unitCost: unit, total, voucher }
}

/** Cancel: issued material back to stock, issue vouchers reversed */
export async function cancelWorkOrder(c: PoolClient, tenantId: number, woId: number, date: string) {
  const wo = await lockWo(c, tenantId, woId)
  if (wo.status === 'Completed') throw new RuleError('A completed order can\'t be cancelled — its output is already in stock.')
  if (wo.status === 'Cancelled') throw new RuleError('Already cancelled.')
  const { rows: mats } = await c.query(`SELECT * FROM work_order_materials WHERE work_order_id = $1 AND kind = 'component'`, [woId])
  for (const m of mats) {
    const left = r4(num(m.qty_issued) - num(m.qty_returned))
    if (left > 0) {
      await move(c, tenantId, { type: 'Production In', productId: m.product_id, qty: left, unitCost: num(m.unit_cost), ref: wo.wo_no, date, notes: `Returned — ${wo.wo_no} cancelled` })
      await c.query('UPDATE work_order_materials SET qty_returned = qty_returned + $2 WHERE id = $1', [m.id, left])
    }
  }
  for (const v of wo.vouchers ?? []) await reverseVoucher(c, tenantId, v, date, '')
  await c.query(`UPDATE work_orders SET status = 'Cancelled' WHERE id = $1`, [woId])
}

/** Materials still to issue vs stock on hand */
export async function shortages(db: Q, tenantId: number, woId: number) {
  const { rows } = await db.query(
    `SELECT m.id, p.code, p.name, p.unit, m.qty_required, m.qty_issued, p.stock_qty FROM work_order_materials m JOIN products p ON p.id = m.product_id
      WHERE m.work_order_id = $1 AND m.kind = 'component'`, [woId])
  return rows.map(m => ({ ...m, toIssue: Math.max(0, num(m.qty_required) - num(m.qty_issued)) }))
    .filter(m => m.toIssue > num(m.stock_qty) + 1e-9)
    .map(m => ({ code: m.code, name: m.name, unit: m.unit, need: r4(m.toIssue), inStock: num(m.stock_qty), short: r4(m.toIssue - num(m.stock_qty)) }))
}

// ── MRP ─────────────────────────────────────────────────────────────────────────
export type PlanRow = {
  productId: number; code: string; name: string; unit: string; type: string; action: 'make' | 'buy'; bomId: number | null
  demandSales: number; demandDependent: number; reorderLevel: number; onHand: number; onOrder: number; suggested: number; reasons: string[]
}

/** Requirements plan: what to make and what to buy */
export async function mrpPlan(db: Q, tenantId: number): Promise<PlanRow[]> {
  const { rows: products } = await db.query(`SELECT id, code, name, unit, type, stock_qty, reorder_level FROM products WHERE tenant_id = $1 AND deleted_at IS NULL AND status = 'Active' AND type <> 'Service'`, [tenantId])
  const P = new Map(products.map(p => [p.id as number, p]))
  // Default active BOM per product, with its components
  const { rows: boms } = await db.query(`SELECT DISTINCT ON (product_id) id, product_id, output_qty FROM boms WHERE tenant_id = $1 AND status = 'Active' ORDER BY product_id, is_default DESC, version DESC`, [tenantId])
  const bomOf = new Map(boms.map(b => [b.product_id as number, b]))
  const { rows: lines } = boms.length ? await db.query(`SELECT bom_id, product_id, qty, scrap_pct FROM bom_lines WHERE kind = 'component' AND bom_id = ANY($1)`, [boms.map(b => b.id)]) : { rows: [] }
  const comps = new Map<number, { productId: number; per: number }[]>()
  for (const b of boms) comps.set(b.product_id, lines.filter(l => l.bom_id === b.id).map(l => ({ productId: l.product_id, per: num(l.qty) * (1 + num(l.scrap_pct) / 100) / (num(b.output_qty) || 1) })))

  // Low-level codes: a product is planned after everything that uses it
  const level = new Map<number, number>()
  const visit = (pid: number, lv: number, depth: number) => {
    if (depth > 20) throw new RuleError('A bill of materials uses itself — fix the loop before planning.')
    if ((level.get(pid) ?? -1) >= lv) return
    level.set(pid, lv)
    for (const c of comps.get(pid) ?? []) visit(c.productId, lv + 1, depth + 1)
  }
  for (const p of products) visit(p.id, 0, 0)

  const gross = new Map<number, number>(), sales = new Map<number, number>(), dep = new Map<number, number>()
  const why = new Map<number, Set<string>>()
  const add = (m: Map<number, number>, k: number, v: number) => m.set(k, (m.get(k) ?? 0) + v)
  const note = (k: number, s: string) => { if (!why.has(k)) why.set(k, new Set()); why.get(k)!.add(s) }

  // Demand 1 — accepted quotations (confirmed customer orders) not yet packed / delivered
  const { rows: props } = await db.query(
    `SELECT p.prop_no, p.items FROM proposals p WHERE p.tenant_id = $1 AND p.status = 'Accepted' AND p.deleted_at IS NULL
        AND NOT EXISTS (SELECT 1 FROM packing_lists l WHERE l.tenant_id = p.tenant_id AND l.proposal_id = p.id AND l.deleted_at IS NULL)`, [tenantId])
  for (const pr of props) for (const it of (Array.isArray(pr.items) ? pr.items : [])) {
    const pid = Number(it.productId) || products.find(p => p.name === it.productName)?.id
    if (pid && P.has(pid) && num(it.qty) > 0) { add(sales, pid, num(it.qty)); add(gross, pid, num(it.qty)); note(pid, pr.prop_no) }
  }
  // Demand 2 — materials still to issue on open work orders
  const { rows: openMat } = await db.query(
    `SELECT m.product_id, SUM(GREATEST(m.qty_required - m.qty_issued, 0)) AS q, string_agg(DISTINCT w.wo_no, ', ') AS wos FROM work_order_materials m JOIN work_orders w ON w.id = m.work_order_id
      WHERE w.tenant_id = $1 AND w.status IN ('Planned','Released','In Progress') AND m.kind = 'component' GROUP BY m.product_id`, [tenantId])
  for (const r of openMat) if (num(r.q) > 0) { add(dep, r.product_id, num(r.q)); add(gross, r.product_id, num(r.q)); note(r.product_id, r.wos) }

  // Supply — open work orders (output) and open purchase orders
  const onOrder = new Map<number, number>()
  const { rows: openWo } = await db.query(`SELECT product_id, SUM(qty_planned - qty_produced) AS q FROM work_orders WHERE tenant_id = $1 AND status IN ('Planned','Released','In Progress') GROUP BY product_id`, [tenantId])
  for (const r of openWo) add(onOrder, r.product_id, num(r.q))
  const { rows: pos } = await db.query(`SELECT items FROM purchase_flow_orders WHERE tenant_id = $1 AND status IN ('Approved','Sent') AND deleted_at IS NULL`, [tenantId]).catch(() => ({ rows: [] as J[] }))
  for (const po of pos) for (const it of (Array.isArray(po.items) ? po.items : [])) {
    const pid = Number(it.productId) || products.find(p => p.name === it.productName)?.id
    if (pid && num(it.qty) > 0) add(onOrder, pid, num(it.qty))
  }

  const order = [...products].sort((a, b) => (level.get(a.id) ?? 0) - (level.get(b.id) ?? 0))
  const out: PlanRow[] = []
  for (const p of order) {
    const g = gross.get(p.id) ?? 0, reorder = num(p.reorder_level)
    const available = num(p.stock_qty) + (onOrder.get(p.id) ?? 0)
    const net = Math.max(0, g + reorder - available)
    const bom = bomOf.get(p.id)
    const isUnitLike = !/kg|ltr|litre|mtr|meter|metre|sqft|gram|ml/i.test(p.unit ?? '')
    const suggested = net > 1e-9 ? (isUnitLike ? Math.ceil(net - 1e-9) : r4(net)) : 0
    if (suggested > 0 && g + reorder > available && reorder > 0 && g < available) note(p.id, 'below reorder level')
    if (suggested > 0 && bom) for (const c of comps.get(p.id) ?? []) { add(gross, c.productId, suggested * c.per); add(dep, c.productId, suggested * c.per); note(c.productId, `make ${p.code}`) }
    if (g > 0 || suggested > 0) out.push({
      productId: p.id, code: p.code, name: p.name, unit: p.unit, type: p.type, action: bom ? 'make' : 'buy', bomId: bom?.id ?? null,
      demandSales: r4(sales.get(p.id) ?? 0), demandDependent: r4(dep.get(p.id) ?? 0), reorderLevel: reorder, onHand: num(p.stock_qty), onOrder: r4(onOrder.get(p.id) ?? 0),
      suggested, reasons: [...(why.get(p.id) ?? [])],
    })
  }
  return out.sort((a, b) => (a.action === b.action ? b.suggested - a.suggested : a.action === 'make' ? -1 : 1))
}

/** One purchase requisition for the "buy" suggestions */
export async function requisitionFromPlan(c: PoolClient, tenantId: number, items: { productId: number; qty: number }[], by: string, date: string) {
  const { rows: prods } = await c.query('SELECT id, code, name, unit, purchase_price, tax_pct FROM products WHERE tenant_id = $1 AND id = ANY($2)', [tenantId, items.map(i => i.productId)])
  const lines = items.map((it, i) => {
    const p = prods.find(x => x.id === it.productId)
    if (!p || !(num(it.qty) > 0)) return null
    const amount = r2(num(it.qty) * num(p.purchase_price)), tax = r2(amount * num(p.tax_pct) / 100)
    return { id: i + 1, productId: p.id, productName: p.name, qty: r4(num(it.qty)), unit: p.unit, unitPrice: num(p.purchase_price), taxPct: num(p.tax_pct), amount, taxAmount: tax, total: r2(amount + tax) }
  }).filter(Boolean) as J[]
  if (!lines.length) throw new RuleError('Choose the materials to buy.')
  const prNo = await nextDocNo(c, 'purchase_requests', 'pr_no', tenantId, undefined, 'PR-')
  const subtotal = r2(lines.reduce((s, l) => s + l.amount, 0)), tax = r2(lines.reduce((s, l) => s + l.taxAmount, 0))
  const { rows: [pr] } = await c.query(
    `INSERT INTO purchase_requests (tenant_id, pr_no, date, requested_by, department, notes, status, items, subtotal, total_tax, grand_total)
     VALUES ($1,$2,$3,$4,'Production',$5,'Draft',$6,$7,$8,$9) RETURNING id, pr_no`,
    [tenantId, prNo, date, by, 'Raised from the manufacturing plan (MRP)', JSON.stringify(lines), subtotal, tax, r2(subtotal + tax)])
  return pr
}
