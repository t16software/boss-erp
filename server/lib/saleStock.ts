/**
 * One sale, its goods out of stock once — delivery challans and sales invoices together.
 *
 * The documents of a sale are linked: an invoice raised from a challan (sales_invoices.dv_id) or a challan made
 * against an invoice (delivery_vouchers.sinv_id). Several invoices can bill one challan (part billing) and several
 * challans can deliver one invoice (part deliveries). Linked documents form a sale group, and for each product the
 * group's goods leave stock once:
 *
 *     out of stock  =  the larger of  (delivered on its challans, billed on its booked invoices)
 *
 * Whichever document needs it takes it: deliver 10 then bill 6 + 4 → the challan takes 10, the invoices nothing;
 * bill 10 then deliver 6 + 4 → the invoice takes 10, the challans nothing; bill 12 against a delivery of 10 → the
 * invoice takes the 2 extra; a product on only one of the documents → that document takes all of it.
 * Each document's part is its own 'Sales Delivery' movements (reference = its number), so its history shows what it
 * took. syncSaleGroup re-balances a group after any change — a booking, a delivery, a cancellation — so the
 * movements always add up. deliveryOf tells an invoice what has been delivered against it.
 *
 * Counted: challans that are Delivered, invoices that are booked (Posted / Paid / Overdue). Drafts, challans in
 * transit and cancelled or deleted documents take nothing (they still link, except cancelled / deleted ones).
 */
import type { PoolClient } from 'pg'

type Q = Pick<PoolClient, 'query'>
export type SaleDocRef = { kind: 'dc' | 'inv'; id: number }
type Product = { id: number; code: string; name: string; unit: string; type: string; cost: number }
type Doc = SaleDocRef & {
  no: string; date: string; branch: string; status: string; created: string
  /** Stocked goods on the document: product id → quantity */
  qty: Map<number, number>
  counts: boolean
}
type Move = { id: number; doc: Doc; product: number; qty: number }
const BOOKED = ['Posted', 'Paid', 'Overdue']
const r3 = (n: number) => Math.round(n * 1000) / 1000
const ymd = (d: unknown) => d instanceof Date
  ? `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` : String(d ?? '').slice(0, 10)
/** A timestamp that sorts as text */
const iso = (d: unknown) => d instanceof Date ? d.toISOString() : String(d ?? '')
const list = (items: unknown): Record<string, unknown>[] =>
  Array.isArray(items) ? items as Record<string, unknown>[] : typeof items === 'string' ? (() => { try { const a = JSON.parse(items); return Array.isArray(a) ? a : [] } catch { return [] } })() : []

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
    qty.set(p.id, r3((qty.get(p.id) ?? 0) + q))
  }
  return qty
}

/** Everything linked to these documents, step by step (cancelled / deleted documents don't link) */
async function linked(c: Q, tenantId: number, dcStart: number[], invStart: number[]) {
  const dcs = new Set<number>(), invs = new Set<number>()
  let dcQ = dcStart, invQ = invStart
  for (let guard = 0; (dcQ.length || invQ.length) && guard < 50; guard++) {
    dcQ.forEach(id => dcs.add(id)); invQ.forEach(id => invs.add(id))
    const nextInv: number[] = [], nextDc: number[] = []
    if (dcQ.length) {
      const { rows } = await c.query(
        `SELECT id FROM sales_invoices WHERE tenant_id = $1 AND deleted_at IS NULL AND status <> 'Cancelled'
            AND (dv_id = ANY($2::int[]) OR id IN (SELECT sinv_id FROM delivery_vouchers WHERE tenant_id = $1 AND id = ANY($2::int[]) AND sinv_id IS NOT NULL))`,
        [tenantId, dcQ])
      for (const r of rows) if (!invs.has(Number(r.id))) nextInv.push(Number(r.id))
    }
    if (invQ.length) {
      const { rows } = await c.query(
        `SELECT id FROM delivery_vouchers WHERE tenant_id = $1 AND deleted_at IS NULL AND status <> 'Cancelled'
            AND (sinv_id = ANY($2::int[]) OR id IN (SELECT dv_id FROM sales_invoices WHERE tenant_id = $1 AND id = ANY($2::int[]) AND dv_id IS NOT NULL))`,
        [tenantId, invQ])
      for (const r of rows) if (!dcs.has(Number(r.id))) nextDc.push(Number(r.id))
    }
    dcQ = [...new Set(nextDc)]; invQ = [...new Set(nextInv)]
  }
  return { dcs, invs }
}

/** The sale group of a document: its documents with their stocked goods */
async function groupOf(c: Q, tenantId: number, start: SaleDocRef) {
  const { dcs, invs } = await linked(c, tenantId, start.kind === 'dc' ? [start.id] : [], start.kind === 'inv' ? [start.id] : [])
  const { rows: dcRows } = await c.query(
    `SELECT id, dv_no AS no, date, branch_code, status, created_at, items, deleted_at IS NOT NULL AS gone
       FROM delivery_vouchers WHERE tenant_id = $1 AND id = ANY($2::int[])`, [tenantId, [...dcs]])
  const { rows: invRows } = await c.query(
    `SELECT id, sinv_no AS no, date, branch_code, status, created_at, items, deleted_at IS NOT NULL AS gone
       FROM sales_invoices WHERE tenant_id = $1 AND id = ANY($2::int[])`, [tenantId, [...invs]])
  const P = await productsFor(c, tenantId, [...dcRows, ...invRows].map(r => r.items))
  const docs: Doc[] = [...dcRows.map(r => ({ r, kind: 'dc' as const })), ...invRows.map(r => ({ r, kind: 'inv' as const }))].map(({ r, kind }) => ({
    kind, id: Number(r.id), no: String(r.no), date: ymd(r.date), branch: String(r.branch_code ?? ''), status: String(r.status), created: iso(r.created_at),
    qty: stockedQty(r.items, P),
    counts: !r.gone && (kind === 'dc' ? r.status === 'Delivered' : BOOKED.includes(String(r.status))),
  }))
  return { docs, products: P.byId }
}

/**
 * One re-balance at a time per organisation: two documents of a sale saved together must not both take the goods.
 * A transaction that also returns stock itself (a cancellation) takes it first, so locks are always taken in one order.
 */
export async function lockSaleStock(c: Q, tenantId: number) {
  await c.query('SELECT pg_advisory_xact_lock($1, $2)', [73018, tenantId])
}

/** Booking order: date, then when it was made */
const byBooking = (a: Doc, b: Doc) => a.date.localeCompare(b.date) || a.created.localeCompare(b.created) || a.id - b.id

/**
 * Re-balance a sale group so that, per product, out of stock = max(delivered, billed). `prefer` is the document
 * just booked / delivered — it takes what is newly needed; otherwise the latest document that has the product.
 * `fromLocationId`: where a challan's goods leave from (its delivery). Safe to run any number of times.
 */
export async function syncSaleGroup(c: Q, tenantId: number, start: SaleDocRef, prefer?: SaleDocRef, fromLocationId?: number | null) {
  await lockSaleStock(c, tenantId)
  const { docs, products } = await groupOf(c, tenantId, start)
  if (!docs.length) return
  const counting = docs.filter(d => d.counts)
  const delivered = new Map<number, number>(), billed = new Map<number, number>()
  for (const d of counting) for (const [p, q] of d.qty) {
    const m = d.kind === 'dc' ? delivered : billed
    m.set(p, r3((m.get(p) ?? 0) + q))
  }
  // What the group's documents have taken out so far
  const docOf = new Map(docs.map(d => [d.no, d]))
  const { rows: mv } = await c.query<{ id: number; reference_no: string; product_id: number; qty: string }>(
    `SELECT id, reference_no, product_id, qty FROM stock_movements
      WHERE tenant_id = $1 AND type = 'Sales Delivery' AND reference_no = ANY($2::text[]) AND product_id IS NOT NULL ORDER BY id`, [tenantId, [...docOf.keys()]])
  const moves: Move[] = mv.map(m => ({ id: Number(m.id), doc: docOf.get(m.reference_no)!, product: Number(m.product_id), qty: Number(m.qty) }))
  const note = (d: Doc) => {
    const others = counting.filter(x => x !== d).map(x => x.no)
    return others.length ? `Sale with ${others.join(', ')}`.slice(0, 500) : ''
  }

  /** Stock back from one of the group's movements — all of it or part */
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

  // A document that doesn't count (draft, in transit, cancelled, deleted) gives back anything it still holds
  for (const m of moves.filter(m => !m.doc.counts)) await giveBack(m, m.qty)

  const productIds = new Set([...delivered.keys(), ...billed.keys(), ...moves.filter(m => m.doc.counts).map(m => m.product)])
  for (const p of productIds) {
    const need = Math.max(delivered.get(p) ?? 0, billed.get(p) ?? 0)
    const held = r3(moves.filter(m => m.doc.counts && m.product === p).reduce((s, m) => s + m.qty, 0))
    let diff = r3(need - held)
    if (diff > 0) {
      const has = counting.filter(d => (d.qty.get(p) ?? 0) > 0).sort(byBooking)
      const target = (prefer && has.find(d => d.kind === prefer.kind && d.id === prefer.id)) ?? has[has.length - 1]
      if (target) await takeOut(target, p, diff)
    } else if (diff < 0) {
      // Too much out: back from the latest documents first
      for (const m of moves.filter(m => m.doc.counts && m.product === p && m.qty > 0).sort((a, b) => byBooking(b.doc, a.doc) || b.id - a.id)) {
        if (diff >= 0) break
        const back = Math.min(m.qty, -diff)
        await giveBack(m, back)
        diff = r3(diff + back)
      }
    }
  }
  // Each movement says which documents it shares the sale with
  for (const d of counting) {
    const ids = moves.filter(m => m.doc === d && m.qty > 0).map(m => m.id)
    if (ids.length) await c.query(`UPDATE stock_movements SET notes = $2 WHERE id = ANY($1::int[]) AND COALESCE(notes, '') <> $2`, [ids, note(d)])
  }
}

/** After a document leaves its sale (cancelled / deleted): re-balance what is left of the groups it was in */
export async function syncAfterLeaving(c: Q, tenantId: number, doc: SaleDocRef) {
  const partners = doc.kind === 'inv'
    ? (await c.query(`SELECT id FROM delivery_vouchers WHERE tenant_id = $1 AND deleted_at IS NULL AND status <> 'Cancelled'
                        AND (sinv_id = $2 OR id = (SELECT dv_id FROM sales_invoices WHERE tenant_id = $1 AND id = $2))`, [tenantId, doc.id])).rows.map(r => ({ kind: 'dc' as const, id: Number(r.id) }))
    : (await c.query(`SELECT id FROM sales_invoices WHERE tenant_id = $1 AND deleted_at IS NULL AND status <> 'Cancelled'
                        AND (dv_id = $2 OR id = (SELECT sinv_id FROM delivery_vouchers WHERE tenant_id = $1 AND id = $2))`, [tenantId, doc.id])).rows.map(r => ({ kind: 'inv' as const, id: Number(r.id) }))
  for (const p of partners) await syncSaleGroup(c, tenantId, p)
}

export type Delivery = {
  status: 'Delivered' | 'Partly delivered' | 'Not delivered'
  /** Per product: billed on the invoice, delivered against it */
  lines: { productId: number; name: string; billed: number; delivered: number }[]
  /** The challans that delivered it */
  challans: string[]
  /** Part of a sale with challans: raised from one, or challans made against it (delivered or not yet) */
  linked: boolean
}
type InvoiceRow = { id: number; date: unknown; created_at?: unknown; dv_id: unknown; status: string; items: unknown; pos_order_id?: unknown; deleted_at?: unknown }

/**
 * What has been delivered against each invoice. Challans made against an invoice count for it first; the rest of
 * a challan's goods go to the invoices raised from it, oldest first — worked out over the whole of each sale, so an
 * invoice reads the same alone or in the list. Invoices of goods only (services alone: no entry); POS bills (handed
 * over at the counter) are not listed.
 */
export async function deliveryOf(c: Q, tenantId: number, invoices: InvoiceRow[]) {
  const out = new Map<number, Delivery>()
  const asked = invoices.filter(i => !i.pos_order_id && !i.deleted_at && i.status !== 'Cancelled').map(i => ({ ...i, id: Number(i.id) }))
  if (!asked.length) return out
  // The other invoices of their sales compete for the same challans
  const { dcs, invs } = await linked(c, tenantId, [], asked.map(i => i.id))
  const known = new Set(asked.map(i => i.id))
  const extra = [...invs].filter(id => !known.has(id))
  const { rows: more } = extra.length
    ? await c.query(`SELECT id, date, created_at, dv_id, status, items FROM sales_invoices
                      WHERE tenant_id = $1 AND id = ANY($2::int[]) AND deleted_at IS NULL AND status <> 'Cancelled' AND pos_order_id IS NULL`, [tenantId, extra])
    : { rows: [] as InvoiceRow[] }
  const inv: InvoiceRow[] = [...asked, ...more.map(r => ({ ...r, id: Number(r.id) }))]
  const { rows: dcAll } = dcs.size
    ? await c.query(`SELECT id, dv_no, date, sinv_id, status, items FROM delivery_vouchers
                      WHERE tenant_id = $1 AND id = ANY($2::int[]) AND deleted_at IS NULL AND status <> 'Cancelled'`, [tenantId, [...dcs]])
    : { rows: [] as { id: number; dv_no: string; date: unknown; sinv_id: unknown; status: string; items: unknown }[] }
  const dcRows = dcAll.filter(d => d.status === 'Delivered')
  const live = new Set(dcAll.map(d => Number(d.id)))
  const against = new Set(dcAll.map(d => Number(d.sinv_id) || 0))
  const P = await productsFor(c, tenantId, [...inv.map(i => i.items), ...dcRows.map(d => d.items)])
  const invQty = new Map(inv.map(i => [i.id, stockedQty(i.items, P)]))
  const got = new Map(inv.map(i => [i.id, new Map<number, number>()]))
  const via = new Map(inv.map(i => [i.id, new Set<string>()]))
  const give = (invId: number, left: Map<number, number>, dvNo: string) => {
    for (const [p, q] of left) {
      if (q <= 0) continue
      const want = r3((invQty.get(invId)!.get(p) ?? 0) - (got.get(invId)!.get(p) ?? 0))
      const take = Math.min(q, Math.max(0, want))
      if (take <= 0) continue
      got.get(invId)!.set(p, r3((got.get(invId)!.get(p) ?? 0) + take)); via.get(invId)!.add(dvNo)
      left.set(p, r3(q - take))
    }
  }
  const ordered = [...inv].sort((a, b) => ymd(a.date).localeCompare(ymd(b.date)) || iso(a.created_at).localeCompare(iso(b.created_at)) || a.id - b.id)
  for (const d of dcRows.sort((a, b) => ymd(a.date).localeCompare(ymd(b.date)) || Number(a.id) - Number(b.id))) {
    const left = stockedQty(d.items, P)
    // 1 · the invoice it was made against
    if (d.sinv_id && invQty.has(Number(d.sinv_id))) give(Number(d.sinv_id), left, d.dv_no)
    // 2 · invoices raised from it, oldest first
    for (const i of ordered.filter(i => Number(i.dv_id) === Number(d.id))) give(i.id, left, d.dv_no)
  }
  for (const i of asked) {
    const q = invQty.get(i.id)!
    if (!q.size) continue
    const lines = [...q].map(([p, billed]) => ({ productId: p, name: P.byId.get(p)?.name ?? '', billed, delivered: Math.min(billed, got.get(i.id)!.get(p) ?? 0) }))
    const all = lines.every(l => l.delivered >= l.billed - 0.0005), none = lines.every(l => l.delivered <= 0.0005)
    out.set(i.id, { status: all ? 'Delivered' : none ? 'Not delivered' : 'Partly delivered', lines, challans: [...via.get(i.id)!],
      linked: live.has(Number(i.dv_id) || 0) || against.has(i.id) })
  }
  return out
}

/** Read-only check for the audit: every sale group's goods out of stock exactly once (max of delivered, billed) */
export async function saleGroupProblems(c: Q, tenantId: number): Promise<string[]> {
  const { rows } = await c.query(
    `SELECT id FROM sales_invoices WHERE tenant_id = $1 AND deleted_at IS NULL AND status <> 'Cancelled' AND dv_id IS NOT NULL
     UNION SELECT sinv_id FROM delivery_vouchers WHERE tenant_id = $1 AND deleted_at IS NULL AND status <> 'Cancelled' AND sinv_id IS NOT NULL`, [tenantId])
  const seen = new Set<string>(), problems: string[] = []
  for (const r of rows) {
    const { docs } = await groupOf(c, tenantId, { kind: 'inv', id: Number(r.id) })
    const key = docs.map(d => `${d.kind}${d.id}`).sort().join(',')
    if (seen.has(key)) continue
    seen.add(key)
    const delivered = new Map<number, number>(), billed = new Map<number, number>()
    for (const d of docs.filter(d => d.counts)) for (const [p, q] of d.qty) {
      const m = d.kind === 'dc' ? delivered : billed
      m.set(p, r3((m.get(p) ?? 0) + q))
    }
    const { rows: mv } = await c.query<{ product_id: number; qty: string }>(
      `SELECT product_id, SUM(qty) AS qty FROM stock_movements WHERE tenant_id = $1 AND type = 'Sales Delivery' AND reference_no = ANY($2::text[]) AND product_id IS NOT NULL GROUP BY product_id`,
      [tenantId, docs.map(d => d.no)])
    const held = new Map(mv.map(m => [Number(m.product_id), Number(m.qty)]))
    for (const p of new Set([...delivered.keys(), ...billed.keys(), ...held.keys()])) {
      const need = Math.max(delivered.get(p) ?? 0, billed.get(p) ?? 0), has = held.get(p) ?? 0
      if (Math.abs(need - has) > 0.0005) problems.push(`${docs.map(d => d.no).join(' + ')}: product ${p} out ${has}, should be ${need}`)
    }
  }
  return problems
}
