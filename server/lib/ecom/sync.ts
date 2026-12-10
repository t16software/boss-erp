/**
 * E-commerce sync — the platform-independent part.
 *
 *   orders   pulled (or pushed by webhook) → ecom_orders → sales invoice
 *            Shopify / WooCommerce: prepaid → Paid, cash on delivery → Posted (to the buyer)
 *            Amazon / Flipkart: Posted to the channel's customer (the marketplace pays it out)
 *   cancel   before any refund → the invoice is cancelled (stock back, ledger reversed)
 *   refund   → credit note (Settled when the invoice was paid, else Issued) + returned items restocked
 *   stock    ERP stock − safety buffer pushed to every linked listing whose quantity changed
 *   links    ERP product ↔ store listing, matched by SKU = product code
 */
import type { PoolClient, Pool } from 'pg'
import { poolForTenant, runWithTenant } from '../../db.js'
import { decryptSecret, encryptSecret } from '../secrets.js'
import { insertSalesInvoice, cancelSalesInvoice, insertCreditNote } from '../../routes/sales-flow.js'
import { customerFor } from '../travelBilling.js'
import { round2 } from '../sales-effects.js'
import { RuleError } from '../sales-rules.js'
import { dayIn, tenantTimeZone } from '../tenantTime.js'
import { gstRate } from './http.js'
import { DEFAULT_SETTINGS, type Channel, type Connector, type ExtListing, type ExtOrder, type LinkRef, type Platform, type Refund } from './types.js'
import { shopify } from './shopify.js'
import { woocommerce } from './woocommerce.js'
import { amazon } from './amazon.js'
import { flipkart } from './flipkart.js'

type Q = Pool | PoolClient
type J = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any

export const CONNECTORS: Record<Platform, Connector> = { shopify, woocommerce, amazon, flipkart }
export const MARKETPLACES: Platform[] = ['amazon', 'flipkart']
export const PLATFORM_LABEL: Record<Platform, string> = { shopify: 'Shopify', woocommerce: 'WooCommerce', amazon: 'Amazon', flipkart: 'Flipkart' }

// ── Channels ──────────────────────────────────────────────────────────────────
export function toChannel(r: J): Channel {
  let creds: Record<string, string> = {}
  try { creds = JSON.parse(decryptSecret(r.credentials) || '{}') } catch { /* unreadable (JWT_SECRET changed) → re-enter */ }
  return { id: r.id, tenantId: r.tenant_id, platform: r.platform, name: r.name, storeUrl: r.store_url, creds, settings: { ...DEFAULT_SETTINGS, ...(r.settings ?? {}) }, state: r.state ?? {} }
}
export const sealCreds = (c: Record<string, string>) => encryptSecret(JSON.stringify(c))

export async function loadChannel(db: Q, tenantId: number, id: number): Promise<Channel> {
  const { rows } = await db.query('SELECT * FROM ecom_channels WHERE id = $1 AND tenant_id = $2', [id, tenantId])
  if (!rows[0]) throw Object.assign(new RuleError('Channel not found.'), { status: 404 })
  return toChannel(rows[0])
}
const saveState = (db: Q, ch: Channel) => db.query('UPDATE ecom_channels SET state = $2 WHERE id = $1', [ch.id, JSON.stringify(ch.state)])

export async function log(db: Q, ch: Pick<Channel, 'id' | 'tenantId'>, kind: string, ok: boolean, message: string) {
  await db.query('INSERT INTO ecom_sync_log (tenant_id, channel_id, kind, ok, message) VALUES ($1,$2,$3,$4,$5)', [ch.tenantId, ch.id, kind, ok, message.slice(0, 2000)])
  // Keep the log short
  await db.query(`DELETE FROM ecom_sync_log WHERE channel_id = $1 AND id < (SELECT id FROM ecom_sync_log WHERE channel_id = $1 ORDER BY id DESC OFFSET 500 LIMIT 1)`, [ch.id])
}

async function tx<T>(pool: Pool, fn: (c: PoolClient) => Promise<T>): Promise<T> {
  const c = await pool.connect()
  try { await c.query('BEGIN'); const r = await fn(c); await c.query('COMMIT'); return r }
  catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e }
  finally { c.release() }
}

// ── Product mapping ───────────────────────────────────────────────────────────
type Mapped = { productId: number | null; productName: string; unit: string; taxPct: number | null; code: string }

/** ERP product for an order line: linked listing first, then product code = SKU */
async function mapLine(db: Q, ch: Channel, l: { externalVariantId: string; sku: string }): Promise<Mapped | null> {
  const { rows } = await db.query(
    `SELECT p.id, p.name, p.unit, p.tax_pct, p.code FROM ecom_product_links k JOIN products p ON p.id = k.product_id
      WHERE k.channel_id = $1 AND k.product_id IS NOT NULL AND ((k.external_variant_id <> '' AND k.external_variant_id = $2) OR (k.external_sku <> '' AND k.external_sku = $3))
      ORDER BY (k.external_variant_id = $2) DESC LIMIT 1`, [ch.id, l.externalVariantId, l.sku])
  const r = rows[0] ?? (l.sku ? (await db.query(
    `SELECT id, name, unit, tax_pct, code FROM products WHERE tenant_id = $1 AND deleted_at IS NULL AND LOWER(code) = LOWER($2) LIMIT 1`, [ch.tenantId, l.sku])).rows[0] : null)
  return r ? { productId: r.id, productName: r.name, unit: r.unit || 'Nos', taxPct: r.tax_pct != null ? Number(r.tax_pct) : null, code: r.code } : null
}

// Stock changed by a sale / cancellation / return — the scheduler pushes it on its next tick
const dirty = new Set<number>()
export const markStockDirty = (tenantId: number) => { dirty.add(tenantId) }
export const takeStockDirty = (tenantId: number) => dirty.delete(tenantId)

// ── Orders ────────────────────────────────────────────────────────────────────
type StoredRefund = Refund & { cn?: string; done?: boolean }
type StoredLine = ExtOrder['lines'][number] & { shipping?: boolean }

/** Order lines as stored: the store's lines plus shipping as its own line */
function storedLines(o: ExtOrder, defaultTax: number): StoredLine[] {
  const ship = o.shipping.net + o.shipping.tax > 0.004
    ? [{ externalProductId: '', externalVariantId: '', sku: '', name: 'Shipping & handling', qty: 1, net: o.shipping.net, tax: o.shipping.tax,
         taxPct: o.shipping.tax > 0 ? gstRate(o.shipping.tax, o.shipping.net, defaultTax) : 0, shipping: true }]
    : []
  return [...o.lines, ...ship]
}

/** Save an order from the store and act on it (invoice / cancel / refunds). Returns what happened. */
export async function upsertOrder(pool: Pool, ch: Channel, o: ExtOrder & { refundOnly?: boolean }, opts: { forceInvoice?: boolean } = {}): Promise<string> {
  return tx(pool, async c => {
    const { rows: ex } = await c.query('SELECT * FROM ecom_orders WHERE channel_id = $1 AND external_id = $2 FOR UPDATE', [ch.id, o.externalId])
    let row = ex[0]
    if (o.refundOnly && !row) return 'ignored (refund for an order not imported)'
    // Refunds accumulate by id; already handled ones keep their credit note
    const old: StoredRefund[] = row?.refunds ?? []
    const refunds: StoredRefund[] = [...old]
    for (const rf of o.refunds ?? []) if (!refunds.some(x => x.externalId === rf.externalId)) refunds.push(rf)
    if (!row) {
      if (ch.settings.importFrom && o.date.slice(0, 10) < ch.settings.importFrom) return 'skipped (before the import start date)'
      const { rows } = await c.query(
        `INSERT INTO ecom_orders (tenant_id, channel_id, external_id, order_no, order_date, customer_name, customer_email, customer_phone, ship_to, payment, store_status, currency, total, tax, lines, refunds)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16) RETURNING *`,
        [ch.tenantId, ch.id, o.externalId, o.orderNo.slice(0, 80), o.date, o.customer.name.slice(0, 160), o.customer.email.slice(0, 160), o.customer.phone.slice(0, 40), o.customer.address,
          o.prepaid ? 'Prepaid' : 'COD', o.storeStatus.slice(0, 40), o.currency, o.total, round2(o.lines.reduce((s, l) => s + l.tax, 0) + o.shipping.tax), JSON.stringify(storedLines(o, ch.settings.defaultTaxPct)), JSON.stringify(refunds)])
      row = rows[0]
    } else if (!o.refundOnly) {
      // Lines are kept from the first import once invoiced (the invoice is the record)
      await c.query(
        `UPDATE ecom_orders SET store_status = $2, payment = $3, total = CASE WHEN invoice_id IS NULL THEN $4 ELSE total END,
                lines = CASE WHEN invoice_id IS NULL THEN $5 ELSE lines END, refunds = $6, updated_at = NOW() WHERE id = $1`,
        [row.id, o.storeStatus.slice(0, 40), o.prepaid ? 'Prepaid' : 'COD', o.total, JSON.stringify(storedLines(o, ch.settings.defaultTaxPct)), JSON.stringify(refunds)])
      row = { ...row, lines: row.invoice_id ? row.lines : storedLines(o, ch.settings.defaultTaxPct), total: row.invoice_id ? row.total : o.total, refunds }
    } else {
      await c.query('UPDATE ecom_orders SET refunds = $2, updated_at = NOW() WHERE id = $1', [row.id, JSON.stringify(refunds)])
      row = { ...row, refunds }
    }
    const r = await processOrder(c, ch, row, o.refundOnly ? null : o, opts)
    if (/invoice |cancelled|refund/.test(r)) markStockDirty(ch.tenantId)
    return r
  })
}

async function setOrder(c: PoolClient, id: number, f: Record<string, unknown>) {
  const keys = Object.keys(f)
  await c.query(`UPDATE ecom_orders SET ${keys.map((k, i) => `${k} = $${i + 2}`).join(', ')}, updated_at = NOW() WHERE id = $1`, [id, ...keys.map(k => f[k])])
}

async function processOrder(c: PoolClient, ch: Channel, row: J, o: ExtOrder | null, opts: { forceInvoice?: boolean }): Promise<string> {
  if (row.status === 'Skipped' && !opts.forceInvoice) return 'skipped'
  const refunds: StoredRefund[] = row.refunds ?? []
  const cancelled = o?.cancelled ?? row.status === 'Cancelled'

  // Cancelled before any credit note → cancel the invoice outright
  if (cancelled) {
    if (row.invoice_id && !(row.credit_notes ?? []).length) await cancelSalesInvoice(c, ch.tenantId, row.invoice_id)
    if (row.status !== 'Cancelled' && !(row.credit_notes ?? []).length) {
      await setOrder(c, row.id, { status: 'Cancelled', error: '', refunds: JSON.stringify(refunds.map(r => ({ ...r, done: true }))) })
      return row.invoice_id ? `cancelled — invoice ${row.invoice_no} cancelled` : 'cancelled'
    }
  }

  let note = 'updated'
  if (!row.invoice_id && !cancelled) {
    if (o?.pending && !opts.forceInvoice) { await setOrder(c, row.id, { status: 'New' }); return 'waiting (not paid / confirmed yet)' }
    if (!ch.settings.autoInvoice && !opts.forceInvoice) return 'waiting for review'
    const made = await invoiceOrder(c, ch, row)
    if (!made.ok) return made.message
    row = { ...row, ...made.row }
    note = made.message
  }

  // Refunds not yet credited
  const pending = refunds.filter(r => !r.done && !r.cn)
  if (row.invoice_id && pending.length) {
    const { rows: [inv] } = await c.query('SELECT id, sinv_no, customer_id, status, grand_total, total_tax, branch_code FROM sales_invoices WHERE id = $1', [row.invoice_id])
    const { rows: [cr] } = await c.query(`SELECT COALESCE(SUM(amount),0)::float AS s FROM credit_notes WHERE sinv_id = $1 AND deleted_at IS NULL AND status <> 'Cancelled'`, [row.invoice_id])
    let left = round2(Number(inv?.grand_total ?? 0) - Number(cr?.s ?? 0))
    const cns: string[] = [...(row.credit_notes ?? [])]
    let refunded = Number(row.refunded_amount)
    for (const rf of pending) {
      const amount = round2(Math.min(rf.amount, left))
      if (!inv || inv.status === 'Cancelled' || amount <= 0) { rf.done = true; continue }
      const cn = await creditRefund(c, ch, inv, row, rf, amount)
      rf.cn = cn; rf.done = true; cns.push(cn); left = round2(left - amount); refunded = round2(refunded + amount)
      note = `${note === 'updated' ? '' : `${note}; `}refund ${amount.toFixed(2)} → ${cn}`
    }
    const status = refunded >= Number(inv?.grand_total ?? 0) - 0.01 ? 'Refunded' : refunded > 0 ? 'Part Refunded' : row.status
    await setOrder(c, row.id, { refunds: JSON.stringify(refunds), credit_notes: cns, refunded_amount: refunded, status })
  }
  return note
}

/** Build and post the sales invoice for an order */
async function invoiceOrder(c: PoolClient, ch: Channel, row: J): Promise<{ ok: true; row: J; message: string } | { ok: false; message: string }> {
  const lines = (row.lines ?? []) as StoredLine[]
  const items: J[] = []
  const unmapped: string[] = []
  for (const l of lines) {
    if (!(l.qty > 0)) continue
    if (l.shipping) { items.push({ productId: null, productName: l.name, unit: 'Nos', qty: 1, unitPrice: l.net, taxPct: l.taxPct ?? 0, discountPct: 0 }); continue }
    const m = await mapLine(c, ch, l)
    if (!m) unmapped.push(l.sku || l.name)
    // Lines without a store tax rate (Flipkart): price incl. GST at the product's rate
    let net = l.net, rate = l.taxPct
    if (rate == null) { rate = m?.taxPct ?? ch.settings.defaultTaxPct; net = round2((l.net + l.tax) / (1 + rate / 100)) }
    items.push({ productId: m?.productId ?? null, productName: m?.productName ?? l.name, unit: m?.unit ?? 'Nos', qty: l.qty, unitPrice: Math.round((net / l.qty) * 10000) / 10000, taxPct: rate, discountPct: 0,
      ...(l.sku ? { sku: l.sku } : {}) })
  }
  if (!items.length) { await setOrder(c, row.id, { status: 'Error', error: 'The order has no items to bill.' }); return { ok: false, message: 'no items' } }
  if (unmapped.length && ch.settings.holdUnmapped) {
    await setOrder(c, row.id, { status: 'Needs Mapping', error: `No ERP product for SKU ${unmapped.join(', ')} — link it in Product Links, then "Invoice now".` })
    return { ok: false, message: `needs mapping (${unmapped.join(', ')})` }
  }

  const marketplace = MARKETPLACES.includes(ch.platform)
  const customerId = ch.settings.customerMode === 'channel' || (marketplace && !row.customer_email)
    ? await customerFor(c, ch.tenantId, `${ch.name} Customers`, '', '', 'Online')
    : await onlineCustomer(c, ch.tenantId, row)
  const tz = await tenantTimeZone(c, ch.tenantId)
  const status = marketplace ? 'Posted' : row.payment === 'Prepaid' ? 'Paid' : 'Posted'
  try {
    const inv = await insertSalesInvoice(c, ch.tenantId, {
      date: dayIn(new Date(row.order_date), tz), customerId, status, taxMode: 'exclusive', items, branchCode: ch.settings.branchCode,
      billTo: row.customer_name, shipTo: row.ship_to, updatedBy: `${ch.name} (sync)`,
      notes: `${ch.name} order ${row.order_no}${unmapped.length ? ` · no stock moved for ${unmapped.join(', ')}` : ''}`,
    })
    await setOrder(c, row.id, { status: 'Invoiced', invoice_id: inv.id, invoice_no: inv.sinvNo, error: unmapped.length ? `Invoiced without stock for ${unmapped.join(', ')}` : '' })
    return { ok: true, row: { invoice_id: inv.id, invoice_no: inv.sinvNo, status: 'Invoiced' }, message: `invoice ${inv.sinvNo} (${status})` }
  } catch (e) {
    if (!(e instanceof RuleError)) throw e
    await setOrder(c, row.id, { status: 'Error', error: e.message })
    return { ok: false, message: e.message }
  }
}

/** Buyer as a customer: by email, then phone / name; new ones go to the "Online" group */
async function onlineCustomer(c: PoolClient, tenantId: number, row: J): Promise<number> {
  if (row.customer_email) {
    const { rows } = await c.query('SELECT id FROM customers WHERE tenant_id = $1 AND deleted_at IS NULL AND LOWER(email) = LOWER($2) ORDER BY id LIMIT 1', [tenantId, row.customer_email])
    if (rows[0]) return rows[0].id
  }
  return customerFor(c, tenantId, row.customer_name || 'Online customer', row.customer_phone ?? '', row.customer_email ?? '', 'Online', row.ship_to ?? '')
}

/** Credit note for a refund + returned items back into stock */
async function creditRefund(c: PoolClient, ch: Channel, inv: J, row: J, rf: StoredRefund, amount: number): Promise<string> {
  const tz = await tenantTimeZone(c, ch.tenantId)
  const date = dayIn(rf.date ? new Date(rf.date) : new Date(), tz)
  const totalTax = Number(inv.grand_total) > 0 ? round2(amount * Number(inv.total_tax) / Number(inv.grand_total)) : 0
  const cn = await insertCreditNote(c, ch.tenantId, {
    date, customerId: inv.customer_id, sinvId: inv.id, amount, totalTax, gstType: '', branchCode: inv.branch_code ?? '',
    status: inv.status === 'Paid' ? 'Settled' : 'Issued', reason: 'Online refund',
    notes: `${ch.name} order ${row.order_no} refund${rf.note ? ` — ${rf.note}` : ''}`, updatedBy: `${ch.name} (sync)`,
    items: rf.lines.map(l => ({ productName: l.sku, qty: l.qty })),
  })
  for (const l of rf.lines.filter(x => x.restock && x.qty > 0)) {
    const m = await mapLine(c, ch, l)
    if (!m?.productId) continue
    const { rows: [p] } = await c.query('SELECT id, code, name, unit, purchase_price FROM products WHERE id = $1', [m.productId])
    await c.query(
      `INSERT INTO stock_movements (tenant_id, mov_no, date, type, product_id, product_code, product_name, unit, qty, unit_cost, total_cost, reference_no, branch_code, notes)
       VALUES ($1,$2,$3,'Sales Return',$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
      [ch.tenantId, `SR-${cn.cnNo}-${p.id}`.slice(0, 40), date, p.id, p.code, p.name, p.unit ?? 'Nos', l.qty, Number(p.purchase_price), round2(l.qty * Number(p.purchase_price)),
        cn.cnNo, inv.branch_code ?? '', `${ch.name} order ${row.order_no} return`])
    await c.query('UPDATE products SET stock_qty = stock_qty + $1 WHERE id = $2 AND tenant_id = $3', [l.qty, p.id, ch.tenantId])
  }
  return cn.cnNo
}

/** A refund entered by hand (Flipkart returns, or anything the store didn't report) */
export async function manualRefund(pool: Pool, ch: Channel, orderId: number, r: { amount: number; lines: { sku: string; qty: number }[]; restock: boolean; note: string }) {
  return tx(pool, async c => {
    const { rows } = await c.query('SELECT * FROM ecom_orders WHERE id = $1 AND channel_id = $2 FOR UPDATE', [orderId, ch.id])
    const row = rows[0]
    if (!row) throw Object.assign(new RuleError('Order not found.'), { status: 404 })
    if (!row.invoice_id) throw new RuleError('Invoice the order first.')
    if (!(r.amount > 0)) throw new RuleError('Enter the refund amount.')
    const refunds: StoredRefund[] = [...(row.refunds ?? []), { externalId: `manual:${Date.now()}`, date: new Date().toISOString(), amount: round2(r.amount), note: r.note,
      lines: r.lines.filter(l => l.qty > 0).map(l => ({ sku: l.sku, externalVariantId: '', qty: l.qty, restock: r.restock })) }]
    return processOrder(c, ch, { ...row, refunds }, null, {})
  })
}

/** Pull orders changed since the last run */
export async function pullOrders(pool: Pool, ch: Channel): Promise<{ seen: number; invoiced: number; problems: number }> {
  const started = new Date()
  const since = ch.state.resumeFrom ? new Date(String(ch.state.resumeFrom))
    : await pool.query('SELECT orders_synced_at FROM ecom_channels WHERE id = $1', [ch.id]).then(r => r.rows[0]?.orders_synced_at
      ? new Date(new Date(r.rows[0].orders_synced_at).getTime() - 10 * 60_000)
      : new Date(Math.max(Date.now() - 7 * 86400_000, ch.settings.importFrom ? Date.parse(`${ch.settings.importFrom}T00:00:00Z`) : 0)))
  delete ch.state.resumeFrom
  const orders = await CONNECTORS[ch.platform].fetchOrders(ch, since)
  let invoiced = 0, problems = 0
  for (const o of orders) {
    try {
      const r = await upsertOrder(pool, ch, o)
      if (r.startsWith('invoice ')) invoiced++
      if (r.startsWith('needs mapping')) problems++
    } catch (e) {
      problems++
      await log(pool, ch, 'orders', false, `Order ${o.orderNo ?? o.externalId}: ${(e as Error).message}`)
    }
  }
  await pool.query('UPDATE ecom_channels SET orders_synced_at = $2, status = $3, last_error = $4, state = $5 WHERE id = $1',
    [ch.id, ch.state.resumeFrom ? since : started, 'Connected', '', JSON.stringify(ch.state)])
  return { seen: orders.length, invoiced, problems }
}

// ── Stock ─────────────────────────────────────────────────────────────────────
/** Push ERP stock to linked listings whose quantity changed (or everything when forced) */
export async function pushStock(pool: Pool, ch: Channel, force = false): Promise<{ pushed: number; failed: number }> {
  const { rows } = await pool.query(
    `SELECT k.id, k.external_id, k.external_variant_id, k.external_sku, k.meta, k.pushed_qty, GREATEST(FLOOR(p.stock_qty - $2), 0)::float AS qty
       FROM ecom_product_links k JOIN products p ON p.id = k.product_id
      WHERE k.channel_id = $1 AND k.sync_stock AND p.deleted_at IS NULL AND p.type <> 'Service'
        AND ($3 OR k.pushed_qty IS NULL OR k.pushed_qty <> GREATEST(FLOOR(p.stock_qty - $2), 0) OR k.pushed_at < NOW() - INTERVAL '12 hours')
      ORDER BY k.pushed_at NULLS FIRST LIMIT 500`, [ch.id, ch.settings.stockBuffer || 0, force])
  if (!rows.length) { await pool.query('UPDATE ecom_channels SET stock_synced_at = NOW() WHERE id = $1', [ch.id]); return { pushed: 0, failed: 0 } }
  const items = rows.map(r => ({ link: { id: r.id, externalId: r.external_id, externalVariantId: r.external_variant_id, sku: r.external_sku, meta: r.meta ?? {} } as LinkRef, qty: Number(r.qty) }))
  const res = await CONNECTORS[ch.platform].setStock(ch, items)
  let pushed = 0, failed = 0
  for (const r of res) {
    const it = items.find(i => i.link.id === r.id)!
    if (r.error) { failed++; await pool.query('UPDATE ecom_product_links SET last_error = $2 WHERE id = $1', [r.id, r.error.slice(0, 500)]) }
    else { pushed++; await pool.query(`UPDATE ecom_product_links SET pushed_qty = $2, pushed_at = NOW(), external_qty = $2, last_error = '' WHERE id = $1`, [r.id, it.qty]) }
  }
  await pool.query('UPDATE ecom_channels SET stock_synced_at = NOW() WHERE id = $1', [ch.id])
  if (pushed || failed) await log(pool, ch, 'stock', failed === 0, `Stock: ${pushed} listing${pushed !== 1 ? 's' : ''} updated${failed ? `, ${failed} failed` : ''}`)
  return { pushed, failed }
}

// ── Listings ──────────────────────────────────────────────────────────────────
async function saveListings(pool: Pool, ch: Channel, list: ExtListing[]) {
  let linked = 0
  for (const x of list) {
    const { rows: [p] } = x.sku ? await pool.query('SELECT id FROM products WHERE tenant_id = $1 AND deleted_at IS NULL AND LOWER(code) = LOWER($2) LIMIT 1', [ch.tenantId, x.sku]) : { rows: [] }
    const { rows } = await pool.query(
      `INSERT INTO ecom_product_links (tenant_id, channel_id, product_id, external_id, external_variant_id, external_sku, external_name, external_price, external_qty, meta)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
       ON CONFLICT (channel_id, external_id, external_variant_id) DO UPDATE SET external_sku = EXCLUDED.external_sku, external_name = EXCLUDED.external_name,
         external_price = EXCLUDED.external_price, external_qty = EXCLUDED.external_qty, meta = ecom_product_links.meta || EXCLUDED.meta,
         product_id = COALESCE(ecom_product_links.product_id, EXCLUDED.product_id)
       RETURNING product_id`,
      [ch.tenantId, ch.id, p?.id ?? null, x.externalId, x.externalVariantId, x.sku.slice(0, 120), x.name.slice(0, 250), x.price, x.qty, JSON.stringify(x.meta)])
    if (rows[0]?.product_id) linked++
  }
  return linked
}

/** Read the store's catalogue (or look up ERP product codes as SKUs) and link by SKU */
export async function importListings(pool: Pool, ch: Channel): Promise<{ listings: number; linked: number }> {
  const con = CONNECTORS[ch.platform]
  let list = await con.fetchListings(ch)
  if (list === null) {
    if (!con.lookupSkus) return { listings: 0, linked: 0 }
    const { rows } = await pool.query(`SELECT code FROM products WHERE tenant_id = $1 AND deleted_at IS NULL AND status = 'Active' AND type <> 'Service' ORDER BY code LIMIT 2000`, [ch.tenantId])
    list = await con.lookupSkus(ch, rows.map(r => r.code))
  }
  const linked = await saveListings(pool, ch, list)
  await log(pool, ch, 'products', true, `Catalogue: ${list.length} listing${list.length !== 1 ? 's' : ''} read, ${linked} linked to ERP products`)
  return { listings: list.length, linked }
}

export async function publishProduct(pool: Pool, ch: Channel, productId: number) {
  const con = CONNECTORS[ch.platform]
  if (!con.createListing) throw new RuleError(`${PLATFORM_LABEL[ch.platform]} listings are created in its seller portal — then use "Import / link catalogue".`)
  const { rows: [p] } = await pool.query('SELECT * FROM products WHERE id = $1 AND tenant_id = $2 AND deleted_at IS NULL', [productId, ch.tenantId])
  if (!p) throw new RuleError('Product not found.')
  const { rowCount } = await pool.query('SELECT 1 FROM ecom_product_links WHERE channel_id = $1 AND product_id = $2', [ch.id, productId])
  if (rowCount) throw new RuleError(`${p.code} is already linked to a listing on ${ch.name}.`)
  const x = await con.createListing(ch, { name: p.name, sku: p.code, price: Number(p.selling_price), qty: Math.max(0, Number(p.stock_qty) - (ch.settings.stockBuffer || 0)), description: p.description ?? '' })
  await saveListings(pool, ch, [{ ...x, sku: x.sku || p.code }])
  await pool.query('UPDATE ecom_product_links SET product_id = $3 WHERE channel_id = $1 AND external_variant_id = $2', [ch.id, x.externalVariantId, productId])
  await log(pool, ch, 'products', true, `Published ${p.code} · ${p.name}`)
  return x
}

export async function pushPrice(pool: Pool, ch: Channel, linkId: number, price?: number, mrp?: number) {
  const con = CONNECTORS[ch.platform]
  if (!con.setPrice) throw new RuleError('Price updates are not supported for this channel.')
  const { rows: [k] } = await pool.query(
    `SELECT k.*, p.selling_price FROM ecom_product_links k LEFT JOIN products p ON p.id = k.product_id WHERE k.id = $1 AND k.channel_id = $2`, [linkId, ch.id])
  if (!k) throw new RuleError('Link not found.')
  const value = price ?? Number(k.selling_price)
  if (!(value > 0)) throw new RuleError('The product has no selling price.')
  await con.setPrice(ch, { id: k.id, externalId: k.external_id, externalVariantId: k.external_variant_id, sku: k.external_sku, meta: k.meta ?? {} }, value, mrp)
  await pool.query('UPDATE ecom_product_links SET external_price = $2, last_error = \'\' WHERE id = $1', [k.id, value])
  await log(pool, ch, 'products', true, `Price of ${k.external_sku || k.external_name} set to ${value.toFixed(2)}`)
  return value
}

// ── One full run for a channel (scheduler and "Sync now") ─────────────────────
const running = new Set<string>()
export async function runChannel(tenantId: number, channelId: number, what: { orders?: boolean; stock?: boolean; forceStock?: boolean } = { orders: true, stock: true }) {
  const key = `${tenantId}:${channelId}`
  if (running.has(key)) return { busy: true }
  running.add(key)
  const pool = poolForTenant(tenantId)
  // Several server instances: only one runs a channel at a time
  const lock = await pool.connect()
  try {
    const { rows: [l] } = await lock.query('SELECT pg_try_advisory_lock(hashtext($1)) AS ok', [`ecom:${channelId}`])
    if (!l.ok) return { busy: true }
    return await runWithTenant(tenantId, async () => {
      const ch = await loadChannel(pool, tenantId, channelId)
      const out: Record<string, unknown> = {}
      try {
        if (what.orders) {
          out.orders = await pullOrders(pool, ch)
          const r = out.orders as { seen: number; invoiced: number; problems: number }
          if (r.seen) await log(pool, ch, 'orders', r.problems === 0, `Orders: ${r.seen} checked, ${r.invoiced} invoiced${r.problems ? `, ${r.problems} need attention` : ''}`)
        }
        if (what.stock && (ch.settings.stockSync || what.forceStock)) out.stock = await pushStock(pool, ch, !!what.forceStock)
      } catch (e) {
        const msg = (e as Error).message
        await pool.query(`UPDATE ecom_channels SET status = 'Error', last_error = $2 WHERE id = $1`, [ch.id, msg.slice(0, 1000)])
        await saveState(pool, ch)
        await log(pool, ch, what.orders ? 'orders' : 'stock', false, msg)
        out.error = msg
      }
      return out
    })
  } finally {
    await lock.query('SELECT pg_advisory_unlock(hashtext($1))', [`ecom:${channelId}`]).catch(() => {})
    lock.release()
    running.delete(key)
  }
}
