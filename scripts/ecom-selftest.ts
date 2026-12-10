/**
 * Self-test of the e-commerce sync against a fake store (no real Shopify / Amazon needed).
 * Creates a "TEST Store" channel in the given tenant, runs orders / cancellation / refund / stock
 * through lib/ecom/sync.ts, checks invoices, credit notes, stock and ledger, then removes the channel
 * (invoices and credit notes stay — they are posted to the ledger).
 *   npx tsx scripts/ecom-selftest.ts <tenantId> [--keep]   (--keep leaves the channel for a look in the UI)
 */
import { poolForTenant, runWithTenant } from '../server/db.js'
import { CONNECTORS, upsertOrder, pushStock, importListings, manualRefund, sealCreds, loadChannel } from '../server/lib/ecom/sync.js'
import type { Connector, ExtOrder } from '../server/lib/ecom/types.js'

const tenantId = Number(process.argv[2])
const keep = process.argv.includes('--keep')
if (!tenantId) { console.error('usage: tsx scripts/ecom-selftest.ts <tenantId>'); process.exit(1) }
const pool = poolForTenant(tenantId)
const ok = (label: string, cond: boolean, extra = '') => { console.log(`${cond ? 'PASS' : 'FAIL'}  ${label}${extra ? ` — ${extra}` : ''}`); if (!cond) process.exitCode = 1 }

const pushed: { sku: string; qty: number }[] = []
const fake: Connector = {
  async test() { return { label: 'fake' } },
  async fetchOrders() { return [] },
  async fetchListings() {
    return [
      { externalId: '9001', externalVariantId: '9001-1', sku: 'P003', name: 'Wireless Keyboard (store)', price: 1499, qty: 10, meta: {} },
      { externalId: '9002', externalVariantId: '9002-1', sku: 'NOPE-1', name: 'Unknown thing', price: 100, qty: 1, meta: {} },
    ]
  },
  async setStock(_ch, items) { for (const i of items) pushed.push({ sku: i.link.sku, qty: i.qty }); return items.map(i => ({ id: i.link.id })) },
}

const order = (id: string, over: Partial<ExtOrder> = {}): ExtOrder => ({
  externalId: id, orderNo: `#T${id}`, date: new Date().toISOString(),
  customer: { name: 'TEST Buyer', email: 'test.buyer@example.com', phone: '+91 90000 77777', address: 'Chennai', state: 'Tamil Nadu' },
  currency: 'INR', prepaid: true, storeStatus: 'paid', cancelled: false, pending: false,
  // 2 keyboards at 1,271.19 + 18% = 1,500.00 each; shipping 50 + 9
  lines: [{ externalProductId: '9001', externalVariantId: '9001-1', sku: 'P003', name: 'Wireless Keyboard', qty: 2, net: 2542.38, tax: 457.62, taxPct: 18 }],
  shipping: { net: 50, tax: 9 }, total: 3059, refunds: [], ...over,
})

await runWithTenant(tenantId, async () => {
  await pool.query(`INSERT INTO feature_flags (tenant_id, key, enabled) VALUES ($1,'ecommerce',TRUE) ON CONFLICT (tenant_id, key) DO UPDATE SET enabled = TRUE`, [tenantId])
  const { rows: [r] } = await pool.query(
    `INSERT INTO ecom_channels (tenant_id, platform, name, credentials, settings, status) VALUES ($1,'shopify',$4,$2,$3,'Connected') RETURNING id`,
    [tenantId, sealCreds({ domain: 'test.myshopify.com', token: 'x' }), JSON.stringify({ autoInvoice: true, stockSync: true, holdUnmapped: true, stockBuffer: 2 }), keep ? 'Demo Shopify Store' : 'TEST Store'])
  const real = CONNECTORS.shopify
  CONNECTORS.shopify = fake
  try {
    const ch = await loadChannel(pool, tenantId, r.id)
    const stock = async () => Number((await pool.query(`SELECT stock_qty FROM products WHERE tenant_id = $1 AND code = 'P003'`, [tenantId])).rows[0].stock_qty)
    const s0 = await stock()

    const imp = await importListings(pool, ch)
    ok('catalogue import links by SKU', imp.listings === 2 && imp.linked === 1, JSON.stringify(imp))

    const id = `T${Date.now()}`
    let res = await upsertOrder(pool, ch, order(id))
    const { rows: [o1] } = await pool.query('SELECT * FROM ecom_orders WHERE channel_id = $1 AND external_id = $2', [ch.id, id])
    const { rows: [inv] } = await pool.query('SELECT * FROM sales_invoices WHERE id = $1', [o1.invoice_id])
    ok('prepaid order → Paid invoice', o1.status === 'Invoiced' && inv?.status === 'Paid', res)
    ok('invoice total = order total', Math.abs(Number(inv.grand_total) - 3059) < 0.05, `${inv.grand_total}`)
    ok('stock out on invoice', await stock() === s0 - 2, `${s0} → ${await stock()}`)

    res = await upsertOrder(pool, ch, order(id))
    ok('same order again does not double-bill', res === 'updated', res)

    // Refund one keyboard with restock
    res = await upsertOrder(pool, ch, order(id, { refunds: [{ externalId: 'R1', date: new Date().toISOString(), amount: 1500, note: 'damaged', lines: [{ sku: 'P003', externalVariantId: '9001-1', qty: 1, restock: true }] }] }))
    const { rows: [o2] } = await pool.query('SELECT * FROM ecom_orders WHERE id = $1', [o1.id])
    const { rows: [cn] } = await pool.query('SELECT * FROM credit_notes WHERE cn_no = $1', [o2.credit_notes[0]])
    ok('refund → Settled credit note', o2.status === 'Part Refunded' && cn?.status === 'Settled' && Number(cn.amount) === 1500, res)
    ok('refunded item restocked', await stock() === s0 - 1, `${await stock()}`)
    res = await upsertOrder(pool, ch, order(id, { refunds: [{ externalId: 'R1', date: new Date().toISOString(), amount: 1500, note: '', lines: [] }] }))
    ok('same refund not credited twice', !/refund/.test(res), res)

    // COD order, then cancelled before shipping
    const id2 = `C${Date.now()}`
    res = await upsertOrder(pool, ch, order(id2, { prepaid: false }))
    const { rows: [o3] } = await pool.query('SELECT * FROM ecom_orders WHERE channel_id = $1 AND external_id = $2', [ch.id, id2])
    const st = (await pool.query('SELECT status FROM sales_invoices WHERE id = $1', [o3.invoice_id])).rows[0].status
    ok('COD order → Posted invoice', st === 'Posted', res)
    res = await upsertOrder(pool, ch, order(id2, { prepaid: false, cancelled: true }))
    const st2 = (await pool.query('SELECT status FROM sales_invoices WHERE id = $1', [o3.invoice_id])).rows[0].status
    ok('cancelled order → invoice cancelled, stock back', st2 === 'Cancelled' && await stock() === s0 - 1, `${res}; stock ${await stock()}`)

    // Unknown SKU is held
    const id3 = `U${Date.now()}`
    res = await upsertOrder(pool, ch, order(id3, { lines: [{ externalProductId: '1', externalVariantId: '1', sku: 'NOPE-9', name: 'Mystery', qty: 1, net: 100, tax: 18, taxPct: 18 }], shipping: { net: 0, tax: 0 }, total: 118 }))
    ok('unknown SKU → Needs Mapping', res.startsWith('needs mapping'), res)

    // Pending (unpaid) order waits
    const id4 = `P${Date.now()}`
    res = await upsertOrder(pool, ch, order(id4, { pending: true }))
    ok('pending order waits', res.startsWith('waiting'), res)

    // Manual return (e.g. Flipkart)
    res = await manualRefund(pool, ch, o1.id, { amount: 1559, lines: [{ sku: 'P003', qty: 1 }], restock: true, note: 'returned' })
    const { rows: [o5] } = await pool.query('SELECT * FROM ecom_orders WHERE id = $1', [o1.id])
    ok('manual refund caps at what is left and marks Refunded', o5.status === 'Refunded' && Number(o5.refunded_amount) === 3059, `${res}; refunded ${o5.refunded_amount}`)

    // Stock push: stock − buffer 2, only changed
    const p1 = await pushStock(pool, ch)
    ok('stock pushed with buffer', p1.pushed === 1 && pushed[0]?.qty === await stock() - 2, JSON.stringify(pushed))
    const p2 = await pushStock(pool, ch)
    ok('unchanged stock not pushed again', p2.pushed === 0)

    // Ledger balanced for the invoice
    const { rows: [lg] } = await pool.query(`SELECT SUM(debit)::float AS d, SUM(credit)::float AS c FROM ledger_entries WHERE tenant_id = $1 AND voucher_no LIKE $2`, [tenantId, `%${inv.sinv_no}`])
    ok('invoice ledger balanced', Math.abs(lg.d - lg.c) < 0.01, `DR ${lg.d} CR ${lg.c}`)
  } finally {
    CONNECTORS.shopify = real
    if (keep) await pool.query(`UPDATE ecom_channels SET state = $2, orders_synced_at = NOW(), stock_synced_at = NOW(), credentials = $3 WHERE id = $1`, [r.id, JSON.stringify({ label: 'Demo Store (INR)' }), sealCreds({ domain: 'demo-store.myshopify.com', token: '' })])
    else await pool.query('DELETE FROM ecom_channels WHERE id = $1', [r.id])
  }
})
await pool.end()
process.exit(process.exitCode ?? 0)
