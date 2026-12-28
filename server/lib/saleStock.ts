/**
 * Goods leave stock when they leave the store: on a delivery challan when it goes out (In Transit, or straight to
 * Delivered), or at the counter on a POS bill. A sales invoice bills the goods; it does not move stock (1.7.0). A
 * challan that went out and is cancelled (or set back to Draft) brings its goods back; a draft never moved any. Their cost goes with them: a challan books it
 * on its voucher DLV-<challan no.> (DR Cost of Goods Sold, CR Stock in Hand), a POS bill in its invoice voucher — so
 * the stock in hand in the books matches the goods in the store.
 *
 * A sale's documents are linked: an invoice raised from a challan (sales_invoices.dv_id) or a challan made against an
 * invoice (delivery_vouchers.sinv_id). Several invoices can bill one challan, several challans can deliver one invoice.
 * Invoices booked before 1.7.0 took their goods out themselves and booked their cost; a challan made for such an
 * invoice delivers on paper — it takes out (and costs) only what the invoice did not. Per product, a sale's challans
 * hold
 *
 *     delivered on them  −  Σ over its invoices  max(0, delivered to the invoice + what it took itself − billed)
 *
 * and their cost vouchers hold the cost of all the sale's goods out of stock, less the cost its invoices booked.
 * syncSaleGroup re-balances a sale after any change (a delivery, a cancellation); deliveryOf tells each invoice what
 * has been delivered.
 *
 * Counted: challans that are In Transit or Delivered, POS bills that are booked. Drafts, cancelled and deleted
 * documents hold nothing. An invoice keeps what it took before 1.7.0 until it is cancelled.
 */
import type { PoolClient } from 'pg'
import { accountFor, existingAccountFor, postVoucher, round2 } from './sales-effects.js'
import { RuleError, todayStr } from './sales-rules.js'

type Q = Pick<PoolClient, 'query'>
export type SaleDocRef = { kind: 'dc' | 'inv'; id: number }
type Product = { id: number; code: string; name: string; unit: string; type: string; cost: number }
type Doc = SaleDocRef & {
  no: string; date: string; branch: string; status: string; created: string; gone: boolean
  /** Invoice: raised from this challan · challan: made against this invoice */
  dvId: number | null; sinvId: number | null
  pos: boolean
  /** Stocked goods on the document: product id → quantity */
  qty: Map<number, number>
  /** Holds goods: a challan that went out (In Transit / Delivered), a booked POS bill (an invoice of before 1.7.0 keeps what it took) */
  counts: boolean
}
type Move = { id: number; doc: Doc; product: number; qty: number }
const BOOKED = ['Posted', 'Paid', 'Overdue']
/** A challan whose goods are out of the store: on the way, or delivered */
export const DC_SENT = ['In Transit', 'Delivered']
const r3 = (n: number) => Math.round(n * 1000) / 1000
const ymd = (d: unknown) => d instanceof Date
  ? `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` : String(d ?? '').slice(0, 10)
/** A timestamp that sorts as text */
const iso = (d: unknown) => d instanceof Date ? d.toISOString() : String(d ?? '')
const list = (items: unknown): Record<string, unknown>[] =>
  Array.isArray(items) ? items as Record<string, unknown>[] : typeof items === 'string' ? (() => { try { const a = JSON.parse(items); return Array.isArray(a) ? a : [] } catch { return [] } })() : []
const add = (m: Map<number, number>, p: number, q: number) => m.set(p, r3((m.get(p) ?? 0) + q))

/** The products on these documents' lines — by id, else by name (as stock movements match them) */
async function productsFor(c: Q, tenantId: number, itemLists: unknown[]) {
  const ids = new Set<number>(), names = new Set<string>()
  for (const items of itemLists) for (const l of list(items)) {
    const id = Number(l.productId ?? l.product_id) || 0
    if (id) ids.add(id); else if (String(l.productName ?? l.product_name ?? '').trim()) names.add(String(l.productName ?? l.product_name).trim().toLowerCase())
  }
  if (!ids.size && !names.size) return { byId: new Map<number, Product>(), byName: new Map<string, Product>() }
  const { rows } = await c.query(
    `SELECT id, code, name, COALESCE(unit, 'Nos') AS unit, type, purchase_price::float AS cost, deleted_at IS NULL AS live FROM products
      WHERE tenant_id = $1 AND (id = ANY($2::int[]) OR LOWER(name) = ANY($3::text[])) ORDER BY id`, [tenantId, [...ids], [...names]])
  const byId = new Map<number, Product>(), byName = new Map<string, Product>()
  for (const r of rows) {
    const p = { id: Number(r.id), code: r.code, name: r.name, unit: r.unit, type: r.type, cost: Number(r.cost) || 0 }
    byId.set(p.id, p)
    if (r.live && !byName.has(String(r.name).toLowerCase())) byName.set(String(r.name).toLowerCase(), p)
  }
  return { byId, byName }
}
function stockedQty(items: unknown, P: { byId: Map<number, Product>; byName: Map<string, Product> }) {
  const qty = new Map<number, number>()
  for (const l of list(items)) {
    const q = Math.abs(Number(l.qty) || 0)
    if (!q) continue
    const id = Number(l.productId ?? l.product_id) || 0
    const p = id ? P.byId.get(id) : P.byName.get(String(l.productName ?? l.product_name ?? '').trim().toLowerCase())
    if (!p || p.type === 'Service') continue
    add(qty, p.id, q)
  }
  return qty
}

/** Everything linked to these documents, step by step (cancelled / deleted documents and POS bills don't link) */
async function linked(c: Q, tenantId: number, dcStart: number[], invStart: number[]) {
  const dcs = new Set<number>(), invs = new Set<number>()
  let dcQ = dcStart, invQ = invStart
  for (let guard = 0; (dcQ.length || invQ.length) && guard < 50; guard++) {
    dcQ.forEach(id => dcs.add(id)); invQ.forEach(id => invs.add(id))
    const nextInv: number[] = [], nextDc: number[] = []
    if (dcQ.length) {
      const { rows } = await c.query(
        `SELECT id FROM sales_invoices WHERE tenant_id = $1 AND deleted_at IS NULL AND status <> 'Cancelled' AND pos_order_id IS NULL
            AND (dv_id = ANY($2::int[]) OR id IN (SELECT sinv_id FROM delivery_vouchers WHERE tenant_id = $1 AND id = ANY($2::int[]) AND sinv_id IS NOT NULL))`,
        [tenantId, dcQ])
      for (const r of rows) if (!invs.has(Number(r.id))) nextInv.push(Number(r.id))
    }
    if (invQ.length) {
      const { rows } = await c.query(
        `SELECT id FROM delivery_vouchers WHERE tenant_id = $1 AND deleted_at IS NULL AND status <> 'Cancelled'
            AND (sinv_id = ANY($2::int[]) OR id IN (SELECT dv_id FROM sales_invoices WHERE tenant_id = $1 AND id = ANY($2::int[]) AND dv_id IS NOT NULL AND pos_order_id IS NULL))`,
        [tenantId, invQ])
      for (const r of rows) if (!dcs.has(Number(r.id))) nextDc.push(Number(r.id))
    }
    dcQ = [...new Set(nextDc)]; invQ = [...new Set(nextInv)]
  }
  return { dcs, invs }
}

/** The documents of these ids with their stocked goods */
async function loadDocs(c: Q, tenantId: number, dcIds: Iterable<number>, invIds: Iterable<number>) {
  const { rows: dcRows } = await c.query(
    `SELECT id, dv_no AS no, date, branch_code, status, created_at, items, deleted_at IS NOT NULL AS gone, sinv_id, NULL::int AS dv_id, NULL::int AS pos_order_id
       FROM delivery_vouchers WHERE tenant_id = $1 AND id = ANY($2::int[])`, [tenantId, [...dcIds]])
  const { rows: invRows } = await c.query(
    `SELECT id, sinv_no AS no, date, branch_code, status, created_at, items, deleted_at IS NOT NULL AS gone, NULL::int AS sinv_id, dv_id, pos_order_id
       FROM sales_invoices WHERE tenant_id = $1 AND id = ANY($2::int[])`, [tenantId, [...invIds]])
  const P = await productsFor(c, tenantId, [...dcRows, ...invRows].map(r => r.items))
  const docs: Doc[] = [...dcRows.map(r => ({ r, kind: 'dc' as const })), ...invRows.map(r => ({ r, kind: 'inv' as const }))].map(({ r, kind }) => {
    const pos = kind === 'inv' && !!r.pos_order_id
    return {
      kind, id: Number(r.id), no: String(r.no), date: ymd(r.date), branch: String(r.branch_code ?? ''), status: String(r.status), created: iso(r.created_at),
      gone: !!r.gone, dvId: r.dv_id ? Number(r.dv_id) : null, sinvId: r.sinv_id ? Number(r.sinv_id) : null, pos,
      qty: stockedQty(r.items, P),
      counts: !r.gone && (kind === 'dc' ? DC_SENT.includes(String(r.status)) : pos ? BOOKED.includes(String(r.status)) : false),
    }
  })
  return { docs, products: P.byId }
}

/** Booking order: date, then when it was made */
const byBooking = (a: Doc, b: Doc) => a.date.localeCompare(b.date) || a.created.localeCompare(b.created) || a.id - b.id

/**
 * What the sale's challans delivered to each of its invoices: a challan made against an invoice delivers it first,
 * the rest of a challan's goods go to the invoices raised from it, oldest first — never more than an invoice bills.
 */
function allocate(docs: Doc[]) {
  const invs = docs.filter(d => d.kind === 'inv' && !d.pos && !d.gone && d.status !== 'Cancelled').sort(byBooking)
  const got = new Map(invs.map(i => [i.id, new Map<number, number>()]))
  /** …of it still on the way (challans In Transit) */
  const transit = new Map(invs.map(i => [i.id, new Map<number, number>()]))
  const via = new Map(invs.map(i => [i.id, new Set<string>()]))
  const give = (inv: Doc, left: Map<number, number>, dc: Doc) => {
    for (const [p, q] of left) {
      if (q <= 0) continue
      const take = Math.min(q, Math.max(0, r3((inv.qty.get(p) ?? 0) - (got.get(inv.id)!.get(p) ?? 0))))
      if (take <= 0) continue
      add(got.get(inv.id)!, p, take); via.get(inv.id)!.add(dc.no); left.set(p, r3(q - take))
      if (dc.status === 'In Transit') add(transit.get(inv.id)!, p, take)
    }
  }
  for (const d of docs.filter(d => d.kind === 'dc' && d.counts).sort((a, b) => a.date.localeCompare(b.date) || a.id - b.id)) {
    const left = new Map(d.qty)
    const own = invs.find(i => i.id === d.sinvId)
    if (own) give(own, left, d)
    for (const i of invs.filter(i => i.dvId === d.id)) give(i, left, d)
  }
  return { invs, got, transit, via }
}

/** What each of these documents holds out of stock: doc no. → product → quantity */
async function heldBy(c: Q, tenantId: number, nos: string[]) {
  const out = new Map<string, Map<number, number>>()
  if (!nos.length) return out
  const { rows } = await c.query<{ reference_no: string; product_id: number; qty: string }>(
    `SELECT reference_no, product_id, SUM(qty) AS qty FROM stock_movements
      WHERE tenant_id = $1 AND type = 'Sales Delivery' AND reference_no = ANY($2::text[]) AND product_id IS NOT NULL GROUP BY 1, 2`, [tenantId, nos])
  for (const r of rows) {
    if (!out.has(r.reference_no)) out.set(r.reference_no, new Map())
    add(out.get(r.reference_no)!, Number(r.product_id), Number(r.qty))
  }
  return out
}

/** Per product, what the sale's challans must hold: delivered less what invoices of before 1.7.0 took for it themselves */
function challanNeed(docs: Doc[], held: Map<string, Map<number, number>>) {
  const { invs, got } = allocate(docs)
  const need = new Map<number, number>()
  for (const d of docs.filter(d => d.kind === 'dc' && d.counts)) for (const [p, q] of d.qty) add(need, p, q)
  for (const i of invs) for (const [p, billed] of i.qty) {
    const overlap = r3((got.get(i.id)!.get(p) ?? 0) + (held.get(i.no)?.get(p) ?? 0) - billed)
    if (overlap > 0 && need.has(p)) need.set(p, Math.max(0, r3(need.get(p)! - overlap)))
  }
  return need
}

/**
 * One re-balance at a time per organisation: two documents of a sale saved together must not both take the goods.
 * A transaction that also returns stock itself (a cancellation) takes it first, so locks are always taken in one order.
 */
export async function lockSaleStock(c: Q, tenantId: number) {
  await c.query('SELECT pg_advisory_xact_lock($1, $2)', [73018, tenantId])
}

/**
 * Re-balance a sale: its challans hold what they delivered (less what invoices of before 1.7.0 took for it), a POS
 * bill holds its own goods, everything else nothing — then its challans' cost vouchers follow. `prefer` is the
 * document just delivered: it takes what is newly needed. `fromLocationId`: where a challan's goods leave from.
 * `upgrade`: books the cost of challans delivered before 1.7.0 — on a day already locked, dated today. Safe to repeat.
 */
export async function syncSaleGroup(c: PoolClient, tenantId: number, start: SaleDocRef, prefer?: SaleDocRef, fromLocationId?: number | null, upgrade = false) {
  await lockSaleStock(c, tenantId)
  const { dcs, invs } = await linked(c, tenantId, start.kind === 'dc' ? [start.id] : [], start.kind === 'inv' ? [start.id] : [])
  const { docs, products } = await loadDocs(c, tenantId, dcs, invs)
  if (!docs.length) return
  const docOf = new Map(docs.map(d => [d.no, d]))
  const { rows: mv } = await c.query<{ id: number; reference_no: string; product_id: number; qty: string }>(
    `SELECT id, reference_no, product_id, qty FROM stock_movements
      WHERE tenant_id = $1 AND type = 'Sales Delivery' AND reference_no = ANY($2::text[]) AND product_id IS NOT NULL ORDER BY id`, [tenantId, [...docOf.keys()]])
  const moves: Move[] = mv.map(m => ({ id: Number(m.id), doc: docOf.get(m.reference_no)!, product: Number(m.product_id), qty: Number(m.qty) }))
  const note = (d: Doc) => {
    const others = docs.filter(x => x !== d && !x.gone && x.status !== 'Cancelled' && (x.kind === 'dc' || !x.pos)).map(x => x.no)
    return others.length ? `Sale with ${others.join(', ')}`.slice(0, 500) : ''
  }
  const holds = (d: Doc) => d.counts || (d.kind === 'inv' && !d.pos && !d.gone && BOOKED.includes(d.status))   // invoices keep what they took (before 1.7.0)

  /** Stock back from one of the sale's movements — all of it or part */
  const giveBack = async (m: Move, qty: number) => {
    if (qty < 0.0005) return
    const left = r3(m.qty - qty)
    if (left <= 0.0005) await c.query('DELETE FROM stock_movements WHERE id = $1', [m.id])
    else await c.query('UPDATE stock_movements SET qty = $2, total_cost = ROUND(unit_cost * $2, 2) WHERE id = $1', [m.id, left])
    m.qty = Math.max(0, left)
    await c.query('UPDATE products SET stock_qty = stock_qty + $1 WHERE id = $2 AND tenant_id = $3', [r3(qty), m.product, tenantId])
  }
  /** More out on a document: onto its movement for the product, else a new one */
  const takeOut = async (doc: Doc, productId: number, qty: number) => {
    const p = products.get(productId)
    if (!p || qty < 0.0005) return
    const mine = moves.find(m => m.doc === doc && m.product === productId && m.qty > 0)
    if (mine) {
      mine.qty = r3(mine.qty + qty)
      await c.query('UPDATE stock_movements SET qty = $2, total_cost = ROUND(unit_cost * $2, 2) WHERE id = $1', [mine.id, mine.qty])
    } else {
      const { rows: [row] } = await c.query<{ id: number }>(
        `INSERT INTO stock_movements (tenant_id, mov_no, date, type, product_id, product_code, product_name, unit, qty, unit_cost, total_cost,
           from_location_id, reference_no, branch_code, notes)
         VALUES ($1,$2,$3,'Sales Delivery',$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) RETURNING id`,
        [tenantId, `SM-${doc.no}-${productId}`.slice(0, 40), doc.date, p.id, p.code, p.name, p.unit, r3(qty), p.cost, Math.round(p.cost * qty * 100) / 100,
         doc.kind === 'dc' && prefer?.kind === 'dc' && prefer.id === doc.id ? fromLocationId ?? null : null, doc.no, doc.branch, note(doc)])
      moves.push({ id: Number(row.id), doc, product: productId, qty: r3(qty) })
    }
    await c.query('UPDATE products SET stock_qty = stock_qty - $1 WHERE id = $2 AND tenant_id = $3', [r3(qty), productId, tenantId])
  }
  const heldOn = (d: Doc, p: number) => r3(moves.filter(m => m.doc === d && m.product === p).reduce((s, m) => s + m.qty, 0))

  // A document that holds nothing (draft, in transit, cancelled, deleted) gives back what it still has
  for (const m of moves.filter(m => !holds(m.doc))) await giveBack(m, m.qty)

  // A POS bill holds its own goods (handed over at the counter)
  for (const d of docs.filter(d => d.pos && d.counts)) {
    for (const p of new Set([...d.qty.keys(), ...moves.filter(m => m.doc === d).map(m => m.product)])) {
      let diff = r3((d.qty.get(p) ?? 0) - heldOn(d, p))
      if (diff > 0) await takeOut(d, p, diff)
      else for (const m of moves.filter(m => m.doc === d && m.product === p && m.qty > 0)) {
        if (diff >= 0) break
        const back = Math.min(m.qty, -diff)
        await giveBack(m, back)
        diff = r3(diff + back)
      }
    }
  }

  // The challans: what they delivered, less what invoices of before 1.7.0 already took out for it
  const challans = docs.filter(d => d.kind === 'dc' && d.counts)
  const held = new Map<string, Map<number, number>>()
  for (const m of moves) { if (!held.has(m.doc.no)) held.set(m.doc.no, new Map()); add(held.get(m.doc.no)!, m.product, m.qty) }
  const need = challanNeed(docs, held)
  for (const p of new Set([...need.keys(), ...moves.filter(m => m.doc.kind === 'dc' && m.doc.counts).map(m => m.product)])) {
    let diff = r3((need.get(p) ?? 0) - challans.reduce((s, d) => s + heldOn(d, p), 0))
    if (diff > 0) {
      const has = challans.filter(d => (d.qty.get(p) ?? 0) > 0).sort(byBooking)
      const target = (prefer && has.find(d => d.kind === prefer.kind && d.id === prefer.id)) ?? has[has.length - 1]
      if (target) await takeOut(target, p, diff)
    } else if (diff < 0) {
      for (const m of moves.filter(m => m.doc.kind === 'dc' && m.doc.counts && m.product === p && m.qty > 0).sort((a, b) => byBooking(b.doc, a.doc) || b.id - a.id)) {
        if (diff >= 0) break
        const back = Math.min(m.qty, -diff)
        await giveBack(m, back)
        diff = r3(diff + back)
      }
    }
  }
  // Each movement says which documents it shares the sale with
  for (const d of docs.filter(d => d.kind === 'dc' || !d.pos)) {
    const ids = moves.filter(m => m.doc === d && m.qty > 0).map(m => m.id)
    if (ids.length) await c.query(`UPDATE stock_movements SET notes = $2 WHERE id = ANY($1::int[]) AND COALESCE(notes, '') <> $2`, [ids, note(d)])
  }
  await bookSaleCost(c, tenantId, docs, prefer, upgrade)
}

/** Cost booked on a challan's vouchers DLV-<no>, DLV-<no>-2 … (DR Cost of Goods Sold) */
async function challanCost(c: Q, tenantId: number, dvNo: string, cogs: string) {
  const { rows: [r] } = await c.query(
    `SELECT COALESCE(SUM(debit - credit), 0)::float AS v, COUNT(DISTINCT voucher_no)::int AS n FROM ledger_entries
      WHERE tenant_id = $1 AND (voucher_no = $2 OR voucher_no LIKE $2 || '-%') AND coa_code = $3`, [tenantId, `DLV-${dvNo}`, cogs])
  const { rows: [all] } = await c.query(
    `SELECT COUNT(DISTINCT voucher_no)::int AS n FROM ledger_entries WHERE tenant_id = $1 AND (voucher_no = $2 OR voucher_no LIKE $2 || '-%')`, [tenantId, `DLV-${dvNo}`])
  return { booked: round2(Number(r.v) || 0), vouchers: Number(all.n) || 0 }
}

/**
 * Book a change of a challan's cost of goods on its next voucher: the first is dated with the challan, later ones
 * (and cancellations: `today`) today. The upgrade (`upgrade`) dates a challan in a locked period today instead.
 */
async function postChallanCost(c: PoolClient, tenantId: number, dc: { no: string; date: string; branch: string }, delta: number, opts: { today?: boolean; upgrade?: boolean } = {}) {
  const [cogs, stock] = [await accountFor(c, tenantId, 'cogs'), await accountFor(c, tenantId, 'inventory')]
  const { vouchers } = await challanCost(c, tenantId, dc.no, cogs)
  const voucherNo = vouchers ? `DLV-${dc.no}-${vouchers + 1}` : `DLV-${dc.no}`
  const v = round2(Math.abs(delta))
  const lines = delta > 0
    ? [{ coaCode: cogs, debit: v, credit: 0, narration: `Cost of goods delivered ${dc.no}` }, { coaCode: stock, debit: 0, credit: v, narration: `Stock delivered ${dc.no}` }]
    : [{ coaCode: stock, debit: v, credit: 0, narration: `Stock back ${dc.no}` }, { coaCode: cogs, debit: 0, credit: v, narration: `Cost of goods back ${dc.no}` }]
  const date = vouchers || opts.today ? todayStr() : dc.date
  try { await postVoucher(c, tenantId, voucherNo, date, dc.branch, lines) }
  catch (e) {
    if (!opts.upgrade || !(e instanceof RuleError) || date === todayStr()) throw e
    await postVoucher(c, tenantId, voucherNo, todayStr(), dc.branch, lines)
  }
}

/**
 * The sale's challans' cost vouchers = cost of the sale's goods out of stock − the cost its invoices booked (before
 * 1.7.0 an invoice booked its own). The change goes on the challan just delivered, else the latest one.
 */
async function bookSaleCost(c: PoolClient, tenantId: number, docs: Doc[], prefer: SaleDocRef | undefined, upgrade: boolean) {
  const challans = docs.filter(d => d.kind === 'dc' && !d.gone && d.status !== 'Cancelled')
  if (!challans.length) return
  const invoices = docs.filter(d => d.kind === 'inv' && !d.pos)
  const cogs = await accountFor(c, tenantId, 'cogs')
  const { rows: [out] } = await c.query(
    `SELECT COALESCE(SUM(total_cost), 0)::float AS v FROM stock_movements WHERE tenant_id = $1 AND type = 'Sales Delivery' AND reference_no = ANY($2::text[])`,
    [tenantId, [...challans, ...invoices].map(d => d.no)])
  const { rows: [inv] } = invoices.length ? await c.query(
    `SELECT COALESCE(SUM(debit - credit), 0)::float AS v FROM ledger_entries WHERE tenant_id = $1 AND coa_code = $2 AND voucher_no = ANY($3::text[])`,
    [tenantId, cogs, invoices.flatMap(d => [`SINV-${d.no}`, `REV-SINV-${d.no}`])]) : { rows: [{ v: 0 }] }
  let booked = 0
  for (const d of challans) booked += (await challanCost(c, tenantId, d.no, cogs)).booked
  const delta = round2(round2(Number(out.v) || 0) - round2(Number(inv.v) || 0) - booked)
  if (Math.abs(delta) < 0.01) return
  const target = (prefer?.kind === 'dc' && challans.find(d => d.id === prefer.id)) || challans.filter(d => d.counts).sort(byBooking).at(-1) || challans.sort(byBooking).at(-1)!
  await postChallanCost(c, tenantId, target, delta, { upgrade })
}

/** A cancelled challan: the cost it booked comes back (dated today) */
export async function unbookChallanCost(c: PoolClient, tenantId: number, dc: { no: string; date: string; branch: string }) {
  const { booked } = await challanCost(c, tenantId, dc.no, await accountFor(c, tenantId, 'cogs'))
  if (Math.abs(booked) >= 0.01) await postChallanCost(c, tenantId, dc, -booked, { today: true })
}

/** After a document leaves its sale (cancelled / deleted): re-balance what is left of the sales it was in */
export async function syncAfterLeaving(c: PoolClient, tenantId: number, doc: SaleDocRef) {
  const partners = doc.kind === 'inv'
    ? (await c.query(`SELECT id FROM delivery_vouchers WHERE tenant_id = $1 AND deleted_at IS NULL AND status <> 'Cancelled'
                        AND (sinv_id = $2 OR id = (SELECT dv_id FROM sales_invoices WHERE tenant_id = $1 AND id = $2))`, [tenantId, doc.id])).rows.map(r => ({ kind: 'dc' as const, id: Number(r.id) }))
    : (await c.query(`SELECT id FROM sales_invoices WHERE tenant_id = $1 AND deleted_at IS NULL AND status <> 'Cancelled' AND pos_order_id IS NULL
                        AND (dv_id = $2 OR id = (SELECT sinv_id FROM delivery_vouchers WHERE tenant_id = $1 AND id = $2))`, [tenantId, doc.id])).rows.map(r => ({ kind: 'inv' as const, id: Number(r.id) }))
  for (const p of partners) await syncSaleGroup(c, tenantId, p)
}

export type Delivery = {
  /** In transit: everything has gone out, some of it is still on the way */
  status: 'Delivered' | 'In transit' | 'Partly delivered' | 'Not delivered'
  /** Per product: billed on the invoice, sent against it (delivered or on the way), of that on the way */
  lines: { productId: number; name: string; billed: number; delivered: number; inTransit: number }[]
  /** The challans that delivered it */
  challans: string[]
  /** Its goods left with the invoice itself (booked before 1.7.0) */
  self: boolean
  /** Part of a sale with challans: raised from one, or challans made against it (delivered or not yet) */
  linked: boolean
}
type InvoiceRow = { id: number; date: unknown; created_at?: unknown; dv_id: unknown; status: string; items: unknown; pos_order_id?: unknown; deleted_at?: unknown }

/**
 * What has been delivered against each invoice: by its challans (made against it first, then the challans it was
 * raised from), or by the invoice itself before 1.7.0 — worked out over the whole of each sale, so an invoice reads
 * the same alone or in the list. Invoices of goods only (services alone: no entry); POS bills (handed over at the
 * counter) are not listed.
 */
export async function deliveryOf(c: Q, tenantId: number, invoices: InvoiceRow[]) {
  const out = new Map<number, Delivery>()
  const asked = invoices.filter(i => !i.pos_order_id && !i.deleted_at && i.status !== 'Cancelled').map(i => Number(i.id))
  if (!asked.length) return out
  const { dcs, invs } = await linked(c, tenantId, [], asked)
  const { docs, products } = await loadDocs(c, tenantId, dcs, invs)
  const { got, transit, via } = allocate(docs)
  const self = await heldBy(c, tenantId, docs.filter(d => d.kind === 'inv').map(d => d.no))
  const live = new Set(docs.filter(d => d.kind === 'dc' && !d.gone && d.status !== 'Cancelled').map(d => d.id))
  const against = new Set(docs.filter(d => d.kind === 'dc' && !d.gone && d.status !== 'Cancelled').map(d => d.sinvId ?? 0))
  for (const id of asked) {
    const i = docs.find(d => d.kind === 'inv' && d.id === id)
    if (!i || !i.qty.size) continue
    const own = self.get(i.no)
    const lines = [...i.qty].map(([p, billed]) => {
      const delivered = Math.min(billed, r3((got.get(i.id)?.get(p) ?? 0) + (own?.get(p) ?? 0)))
      return { productId: p, name: products.get(p)?.name ?? '', billed, delivered, inTransit: Math.min(delivered, transit.get(i.id)?.get(p) ?? 0) }
    })
    const all = lines.every(l => l.delivered >= l.billed - 0.0005), none = lines.every(l => l.delivered <= 0.0005)
    const onTheWay = lines.some(l => l.inTransit > 0.0005)
    out.set(i.id, { status: all ? (onTheWay ? 'In transit' : 'Delivered') : none ? 'Not delivered' : 'Partly delivered', lines, challans: [...(via.get(i.id) ?? [])],
      self: [...(own?.values() ?? [])].some(q => q > 0), linked: live.has(i.dvId ?? 0) || against.has(i.id) })
  }
  return out
}

/** Read-only check for the audit: every sale's challans (sent ones) hold what they should, and their cost vouchers its cost */
export async function saleGroupProblems(c: Q, tenantId: number): Promise<string[]> {
  const { rows } = await c.query(
    `SELECT id FROM delivery_vouchers WHERE tenant_id = $1 AND deleted_at IS NULL AND status = ANY($2::text[]) ORDER BY id`, [tenantId, DC_SENT])
  const seen = new Set<string>(), problems: string[] = []
  const cogs = await existingAccountFor(c, tenantId, 'cogs')
  for (const r of rows) {
    const { dcs, invs } = await linked(c, tenantId, [Number(r.id)], [])
    const { docs } = await loadDocs(c, tenantId, dcs, invs)
    const key = docs.map(d => `${d.kind}${d.id}`).sort().join(',')
    if (seen.has(key)) continue
    seen.add(key)
    const held = await heldBy(c, tenantId, docs.map(d => d.no))
    const need = challanNeed(docs, held)
    const challans = docs.filter(d => d.kind === 'dc' && d.counts)
    for (const p of new Set([...need.keys(), ...challans.flatMap(d => [...(held.get(d.no)?.keys() ?? [])])])) {
      const has = r3(challans.reduce((s, d) => s + (held.get(d.no)?.get(p) ?? 0), 0)), should = need.get(p) ?? 0
      if (Math.abs(has - should) > 0.0005) problems.push(`${docs.map(d => d.no).join(' + ')}: product ${p} out ${has} on the challans, should be ${should}`)
    }
    if (cogs) {
      const invoices = docs.filter(d => d.kind === 'inv' && !d.pos), live = docs.filter(d => d.kind === 'dc' && !d.gone && d.status !== 'Cancelled')
      const { rows: [o] } = await c.query(`SELECT COALESCE(SUM(total_cost), 0)::float AS v FROM stock_movements WHERE tenant_id = $1 AND type = 'Sales Delivery' AND reference_no = ANY($2::text[])`, [tenantId, [...live, ...invoices].map(d => d.no)])
      const { rows: [i] } = await c.query(`SELECT COALESCE(SUM(debit - credit), 0)::float AS v FROM ledger_entries WHERE tenant_id = $1 AND coa_code = $2 AND voucher_no = ANY($3::text[])`, [tenantId, cogs, invoices.flatMap(d => [`SINV-${d.no}`, `REV-SINV-${d.no}`])])
      let booked = 0
      for (const d of live) booked += (await challanCost(c, tenantId, d.no, cogs)).booked
      const should = round2(Number(o.v) - Number(i.v))
      if (Math.abs(booked - should) > 0.05) problems.push(`${docs.map(d => d.no).join(' + ')}: challan cost booked ₹${booked.toFixed(2)}, should be ₹${should.toFixed(2)}`)
    }
  }
  return problems
}
