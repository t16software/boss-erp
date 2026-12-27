import { Router } from 'express'
import type { PoolClient } from 'pg'
import pool from '../db.js'
import { authenticate, requireRole } from '../middleware/auth.js'
import { toCamel } from '../lib/transform.js'
import { RuleError, nextDocNo } from '../lib/sales-rules.js'
import { insertSalesInvoice, cancelPosInvoice } from './sales-flow.js'
import { notifyPosSession, posMailPlan, sessionBills, summarise, paymentsOf, type SessionRow } from '../lib/posSession.js'
import { checkPosDiscounts } from '../lib/discountPolicy.js'
import { cleanPosSettings, loadPosSettings } from '../lib/posSettings.js'
import { wholeRupeePrices } from '../lib/wholeRupee.js'
import { tenantToday } from '../lib/tenantTime.js'

const router = Router()
router.use(authenticate)

/**
 * Who may sell, void and run shifts: every role but the read-only Auditor (custom roles by their
 * POS permissions — lib/permissions.ts); POS setup: Admins and Finance Managers.
 */
const POS_ROLES = ['Super Admin', 'Admin', 'Finance Manager', 'Branch Accountant']
const POS_SETUP_ROLES = ['Super Admin', 'Admin', 'Finance Manager']

const r2 = (n: number) => Math.round(n * 100) / 100
/** POS amounts and quantities: never negative, at most 8 digits before the decimal point (₹9,99,99,999.99) */
export const POS_MAX = 99_999_999.99
const tooBig = (n: number) => !Number.isFinite(n) || n > POS_MAX

// Order rows with their line items (so the till's history and receipts survive a reload)
const ORDER_SELECT = `
  SELECT o.*,
         COALESCE((SELECT json_agg(i ORDER BY i.sort_order) FROM pos_order_items i WHERE i.order_id = o.id), '[]') AS items,
         (SELECT s.sinv_no FROM sales_invoices s WHERE s.pos_order_id = o.id AND s.deleted_at IS NULL ORDER BY s.id DESC LIMIT 1) AS invoice_no
    FROM pos_orders o`

const presentOrder = (row: Record<string, unknown>) => {
  const o = toCamel(row) as Record<string, unknown>
  o.items = (Array.isArray(row.items) ? row.items : []).map(i => toCamel(i as Record<string, unknown>))
  o.change = o.changeAmt
  return o
}

const fetchOrder = async (db: Pick<PoolClient, 'query'>, where: string, params: unknown[]) => {
  const { rows } = await db.query(`${ORDER_SELECT} WHERE ${where}`, params)
  return rows[0] ? presentOrder(rows[0]) : null
}

/** GET /api/pos/orders */
router.get('/orders', async (req, res) => {
  const tenantId = req.user!.tenantId
  const { status, from, to, cashierId } = req.query as Record<string, string>
  let sql = `${ORDER_SELECT} WHERE o.tenant_id = $1`
  const params: unknown[] = [tenantId]
  let idx = 2
  if (status)    { sql += ` AND o.status = $${idx++}`;     params.push(status) }
  if (cashierId) { sql += ` AND o.cashier_id = $${idx++}`; params.push(cashierId) }
  if (from)      { sql += ` AND o.date >= $${idx++}`;      params.push(from) }
  if (to)        { sql += ` AND o.date <= $${idx++}`;      params.push(to) }
  sql += ' ORDER BY o.date DESC, o.id DESC'
  const { rows } = await pool.query(sql, params)
  res.json(rows.map(presentOrder))
})

/** GET /api/pos/orders/:id  (with items) */
router.get('/orders/:id', async (req, res) => {
  const order = await fetchOrder(pool, 'o.id = $1 AND o.tenant_id = $2', [req.params.id, req.user!.tenantId])
  if (!order) { res.status(404).json({ error: 'Not found' }); return }
  res.json(order)
})

type SaleLine = {
  productId: number; productCode: string; productName: string; unit: string; qty: number; unitPrice: number
  discountPct: number; taxPct: number; discountAmount: number; taxAmount: number; total: number
}

/**
 * The bill as the server works it out: every line must be an active product of this organisation at
 * its current price and GST rate (the register can't change prices), and the line / bill amounts are
 * recomputed from those — so a tampered or out-of-date register can't sell at the wrong price.
 */
async function priceLines(client: PoolClient, tenantId: number, raw: Record<string, unknown>[], allowPriceEdit = true, wholeRupee = false): Promise<SaleLine[]> {
  if (raw.length === 0) throw new RuleError('The cart is empty.')
  if (raw.length > 500) throw new RuleError('A bill can have up to 500 lines.')
  const ids = raw.map((it, n) => {
    const id = Number(it.productId)
    if (!id) throw new RuleError(`Line ${n + 1}: product is missing.`)
    return id
  })
  const { rows } = await client.query(
    `SELECT id, code, name, unit, status, selling_price::float AS price, tax_pct::float AS tax FROM products
      WHERE tenant_id = $1 AND id = ANY($2) AND deleted_at IS NULL`, [tenantId, ids])
  const byId = new Map(rows.map(r => [Number(r.id), r]))
  return raw.map((it, n) => {
    const p = byId.get(ids[n])
    const label = String(it.productName ?? `Line ${n + 1}`)
    if (!p) throw new RuleError(`${label} is no longer in the product list — remove it from the cart.`)
    if (p.status !== 'Active') throw new RuleError(`${p.name} is inactive and can't be sold — remove it from the cart.`)
    const qty = Number(it.qty)
    if (!(qty > 0)) throw new RuleError(`${p.name}: quantity must be more than zero.`)
    if (tooBig(qty)) throw new RuleError(`${p.name}: quantity can have at most 8 digits.`)
    // Whole-rupee prices (Finance & Tax): the line and the price list it is checked against, both in whole rupees
    const unitPrice = wholeRupee ? Math.round(Number(it.unitPrice)) : r2(Number(it.unitPrice))
    const listPrice = wholeRupee ? Math.round(Number(p.price)) : r2(p.price)
    if (!(unitPrice >= 0) || tooBig(unitPrice)) throw new RuleError(`${p.name}: the price must be 0 or more, with at most 8 digits.`)
    const taxPct = Number(it.taxPct ?? 0)
    // The cashier may sell above the price list (a price changed in the cart), never below it.
    // Below it (or a different GST rate): the price list changed since the item went in — the register updates.
    if (!allowPriceEdit && unitPrice > listPrice + 0.005) throw new RuleError(`Changing prices at the register is switched off (POS → Config) — ${p.name} sells at ₹${listPrice.toFixed(2)}.`)
    if (!(unitPrice >= listPrice - 0.005) || Math.abs(taxPct - Number(p.tax)) > 0.001) {
      const err = new RuleError(unitPrice < listPrice - 0.005 && Math.abs(taxPct - Number(p.tax)) <= 0.001
        ? `${p.name} can't be sold below ₹${listPrice.toFixed(2)} (its price). The register has been updated — check the total and charge again.`
        : `The price of ${p.name} has changed to ₹${listPrice.toFixed(2)}${Number(p.tax) ? ` + ${p.tax}% GST` : ''}. The register has been updated — check the total and charge again.`)
      Object.assign(err, { code: 'PRICE_CHANGED' })
      throw err
    }
    const discountPct = Number(it.discountPct ?? 0)
    if (!(discountPct >= 0 && discountPct <= 100)) throw new RuleError(`${p.name}: discount must be between 0 and 100%.`)
    const base = qty * unitPrice
    const discountAmount = base * discountPct / 100
    const taxAmount = (base - discountAmount) * taxPct / 100
    return {
      productId: p.id, productCode: p.code, productName: p.name, unit: p.unit ?? 'Nos', qty, unitPrice, discountPct, taxPct,
      discountAmount: r2(discountAmount), taxAmount: r2(taxAmount), total: r2(base - discountAmount + taxAmount),
    }
  })
}

/** How the bill was paid: cash must cover what is not paid another way; change is worked out here */
function settlePayment(order: Record<string, unknown>, grandTotal: number, takes: (m: unknown) => boolean, allowSplit: boolean) {
  const method = String(order.paymentMethod ?? '')
  if (!method) throw new RuleError('Payment method is required.')
  if (!takes(method)) throw new RuleError(`${method} payments are turned off in POS → Config.`)
  const split = /^\s*([A-Za-z ]+?)\s*:\s*[^\d-]*([\d,]+(?:\.\d+)?)/.exec(String(order.splitPayment ?? ''))
  if (order.splitPayment && !split) throw new RuleError('The split payment is not readable — choose the second method and amount again.')
  if (split) {
    const amt = r2(Number(split[2].replace(/,/g, '')))
    if (!allowSplit || !takes(split[1])) throw new RuleError('Split payments with this method are turned off in POS → Config.')
    if (split[1] === method) throw new RuleError('Choose a different method for the second part of a split payment.')
    if (tooBig(amt)) throw new RuleError('The split amount can have at most 8 digits.')
    if (!(amt > 0 && amt < grandTotal)) throw new RuleError('The split amount must be more than zero and less than the bill total.')
    return { amountPaid: grandTotal, change: 0, splitPayment: `${split[1]}: ₹${amt.toFixed(2)}` }
  }
  if (method === 'Cash') {
    const tendered = r2(Number(order.amountPaid ?? grandTotal))
    if (tooBig(tendered)) throw new RuleError('Cash received can have at most 8 digits.')
    if (!(tendered >= grandTotal - 0.005)) throw new RuleError(`Cash received (₹${tendered.toFixed(2)}) is less than the bill total (₹${grandTotal.toFixed(2)}).`)
    return { amountPaid: tendered, change: r2(tendered - grandTotal), splitPayment: null }
  }
  return { amountPaid: grandTotal, change: 0, splitPayment: null }
}

/**
 * POST /api/pos/orders — checkout. In ONE transaction: the order, its lines and a Paid sales
 * invoice (stock out, sale + GST + receipt in the ledger). Number, time, prices and totals are set here.
 * `clientRef` (one per cart) makes a repeated request return the sale already booked.
 */
router.post('/orders', requireRole(...POS_ROLES), async (req, res) => {
  const tenantId = req.user!.tenantId
  const cashierId = req.user!.userId
  const { items, ...order } = req.body as Record<string, unknown> & { items?: Record<string, unknown>[] }
  const clientRef = typeof order.clientRef === 'string' && /^[A-Za-z0-9_-]{8,64}$/.test(order.clientRef) ? order.clientRef : null

  // Sent again (the reply to the first try was lost): hand back the sale already booked
  if (clientRef) {
    const done = await fetchOrder(pool, 'o.tenant_id = $1 AND o.client_ref = $2', [tenantId, clientRef])
    if (done) { res.status(200).json(done); return }
  }

  const settings = await loadPosSettings(tenantId)
  const takes = (m: unknown) => settings.paymentMethods.includes(String(m) as never)
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    const lines = await priceLines(client, tenantId, Array.isArray(items) ? items : [], settings.allowPriceEdit, await wholeRupeePrices(client, tenantId))
    const lineSum = r2(lines.reduce((s, l) => s + l.total, 0))
    const orderDisc = r2(Number(order.orderDiscountAmt ?? 0))
    if (tooBig(lineSum)) throw new RuleError('The bill total can have at most 8 digits — split it into smaller bills.')
    if (!(orderDisc >= 0 && orderDisc <= lineSum)) throw new RuleError('The bill discount must be between zero and the bill total.')
    // Discount policy (Business Control → Discounts): line discounts and the bill discount
    await checkPosDiscounts(tenantId, lines, orderDisc, lineSum)
    const subtotal = r2(lines.reduce((s, l) => s + l.qty * l.unitPrice, 0))
    const lineDisc = r2(lines.reduce((s, l) => s + l.discountAmount, 0))
    const totalTax = r2(lines.reduce((s, l) => s + l.taxAmount, 0))
    const grandTotal = r2(lineSum - orderDisc)
    // The register showed this total — a different one means it is out of date
    if (order.grandTotal !== undefined && Math.abs(Number(order.grandTotal) - grandTotal) > 0.05) {
      throw new RuleError(`The bill total is ₹${grandTotal.toFixed(2)}, not ₹${Number(order.grandTotal).toFixed(2)} — check the cart and charge again.`)
    }
    const pay = settlePayment(order, grandTotal, takes, settings.allowSplit)

    // Customer: one of this organisation's, and required when POS → Config asks for it
    const customerId = Number(order.customerId) || null
    let customerName = 'Walk-in Customer'
    if (customerId) {
      const { rows: [c] } = await client.query('SELECT name FROM customers WHERE id = $1 AND tenant_id = $2 AND deleted_at IS NULL', [customerId, tenantId])
      if (!c) throw new RuleError('The chosen customer no longer exists — pick another or sell as walk-in.')
      customerName = c.name
    } else {
      const { rows: [cfg] } = await client.query('SELECT require_customer FROM pos_config WHERE tenant_id = $1', [tenantId])
      if (cfg?.require_customer) throw new RuleError('Choose a customer for this sale (POS → Config requires one).')
    }

    // The shift whose drawer takes this bill: the cashier's own, else the counter's — none, no sale
    const counterId = Number(order.counterId) || null
    const { rows: [shift] } = await client.query(
      `SELECT id FROM pos_cash_sessions WHERE tenant_id = $1 AND status = 'Open' AND (cashier_id = $2 OR ($3::int IS NOT NULL AND counter_id = $3))
        ORDER BY (cashier_id = $2) DESC, opened_at DESC LIMIT 1`, [tenantId, cashierId, counterId])
    if (!shift) throw new RuleError('No open shift for this register — open the cash drawer (Open Cash) before charging.')

    const orderNo = await nextDocNo(client, 'pos_orders', 'order_no', tenantId, null, 'POS-')
    // The sale's branch: the one asked for if it is an active branch, else the organisation's first active branch
    const { rows: br } = await client.query(
      `SELECT code FROM branches WHERE tenant_id = $1 AND status = 'Active' ORDER BY (code = $2) DESC, id LIMIT 1`,
      [tenantId, String(order.branchCode ?? '')])
    const branchCode: string = br[0]?.code ?? ''
    const { rows } = await client.query(
      `INSERT INTO pos_orders
        (tenant_id, order_no, date, customer_id, customer_name, cashier_id,
         subtotal, total_discount, total_tax, grand_total, order_discount_amt,
         amount_paid, change_amt, payment_method, split_payment, status, branch_code, note, session_id, client_ref)
       VALUES ($1,$2,NOW(),$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,'Paid',$15,$16,$17,$18)
       RETURNING id`,
      [tenantId, orderNo, customerId, customerName, cashierId, subtotal, r2(lineDisc + orderDisc), totalTax, grandTotal,
       orderDisc, pay.amountPaid, pay.change, order.paymentMethod, pay.splitPayment,
       branchCode, String(order.note ?? '').slice(0, 500) || null, shift.id, clientRef])
    const orderId = rows[0].id as number
    for (const [i, l] of lines.entries()) {
      await client.query(
        `INSERT INTO pos_order_items
          (order_id, product_id, product_code, product_name, unit, qty, unit_price,
           discount_pct, tax_pct, discount_amount, tax_amount, total, sort_order)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
        [orderId, l.productId, l.productCode, l.productName, l.unit, l.qty, l.unitPrice, l.discountPct, l.taxPct, l.discountAmount, l.taxAmount, l.total, i])
    }

    // The sale itself: a Paid invoice numbered like the order (POS = paid on the spot), dated in the organisation's time zone
    const today = await tenantToday(client, tenantId)
    await insertSalesInvoice(client, tenantId, {
      sinvNo: orderNo, posOrderId: orderId, dvId: null, customerId,
      branchCode, date: today, dueDate: today, status: 'Paid',
      subtotal, totalDiscount: r2(lineDisc + orderDisc), totalTax, grandTotal,
      gstType: order.gstType === 'igst' ? 'igst' : 'cgst_sgst',
      items: lines.map(l => ({ ...l, amount: r2(l.qty * l.unitPrice) })),
      notes: `POS Order: ${orderNo}${customerId ? ` — ${customerName}` : ''}`,
      updatedBy: req.user!.email,
      // Cash into the cash account, card / UPI into the bank (a split bill: each part to its own)
      paidWith: Object.entries(paymentsOf({ payment_method: String(order.paymentMethod), split_payment: pay.splitPayment, grand_total: grandTotal }))
        .map(([method, amount]) => ({ method, amount })),
    })
    await client.query('COMMIT')
    res.status(201).json(await fetchOrder(pool, 'o.id = $1', [orderId]))
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {})
    // The same cart sent twice at the same moment: the other request booked it — return that sale
    if (clientRef && (err as { code?: string }).code === '23505') {
      const done = await fetchOrder(pool, 'o.tenant_id = $1 AND o.client_ref = $2', [tenantId, clientRef])
      if (done) { res.status(200).json(done); return }
    }
    throw err
  } finally {
    client.release()
  }
})

/**
 * PATCH /api/pos/orders/:id/void — void a sale: invoice cancelled, stock returned, ledger reversed.
 * A bill whose shift is closed and that took cash can't be voided: that cash was counted when the
 * drawer closed, so giving it back would leave today's drawer short — record a return (credit note).
 */
router.patch('/orders/:id/void', requireRole(...POS_ROLES), async (req, res) => {
  const tenantId = req.user!.tenantId
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    const { rows } = await client.query(
      `SELECT o.status, o.order_no, o.payment_method, o.split_payment, o.grand_total::float AS grand_total, s.status AS shift_status
         FROM pos_orders o LEFT JOIN pos_cash_sessions s ON s.id = o.session_id
        WHERE o.id = $1 AND o.tenant_id = $2 FOR UPDATE OF o`, [req.params.id, tenantId])
    const o = rows[0]
    if (!o) { await client.query('ROLLBACK'); res.status(404).json({ error: 'Not found' }); return }
    if (o.status !== 'Void') {
      const cash = paymentsOf(o).Cash ?? 0
      if (o.shift_status && o.shift_status !== 'Open' && cash > 0) {
        throw new RuleError(`${o.order_no}'s shift is closed and its cash was counted. Record the return as a credit note on the invoice instead of voiding.`)
      }
      await cancelPosInvoice(client, tenantId, Number(req.params.id))
      await client.query(`UPDATE pos_orders SET status = 'Void' WHERE id = $1`, [req.params.id])
    }
    await client.query('COMMIT')
    res.json(await fetchOrder(pool, 'o.id = $1', [req.params.id]))
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {})
    throw err
  } finally {
    client.release()
  }
})

/** GET /api/pos/config */
router.get('/config', async (req, res) => {
  const tenantId = req.user!.tenantId
  const { rows } = await pool.query('SELECT * FROM pos_config WHERE tenant_id = $1', [tenantId])
  if (!rows[0]) { res.json(null); return }
  const row = toCamel(rows[0]) as Record<string, unknown>
  // Parse counters if stored as string
  if (typeof row.counters === 'string') {
    try { row.counters = JSON.parse(row.counters) } catch { row.counters = [] }
  }
  row.settings = cleanPosSettings(rows[0].settings)
  res.json(row)
})

/** PUT /api/pos/config */
router.put('/config', requireRole(...POS_SETUP_ROLES), async (req, res) => {
  const tenantId = req.user!.tenantId
  const b = req.body
  const counters = Array.isArray(b.counters) ? JSON.stringify(b.counters) : '[]'
  // Settings left out keep what is saved (an older client sends none)
  const settings = b.settings === undefined ? null : JSON.stringify(cleanPosSettings(b.settings))
  const { rows } = await pool.query(
    `INSERT INTO pos_config (tenant_id, upi_vpa, upi_name, upi_description, receipt_footer, allow_cash_discount, require_customer, counters, settings)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8, COALESCE($9::jsonb, '{}'::jsonb))
     ON CONFLICT (tenant_id) DO UPDATE SET
       upi_vpa = EXCLUDED.upi_vpa, upi_name = EXCLUDED.upi_name,
       upi_description = EXCLUDED.upi_description, receipt_footer = EXCLUDED.receipt_footer,
       allow_cash_discount = EXCLUDED.allow_cash_discount, require_customer = EXCLUDED.require_customer,
       counters = EXCLUDED.counters,
       settings = COALESCE($9::jsonb, pos_config.settings),
       updated_at = NOW()
     RETURNING *`,
    [tenantId, b.upiVpa ?? '', b.upiName ?? '', b.upiDescription ?? '', b.receiptFooter ?? '', b.allowCashDiscount ?? false, b.requireCustomer ?? false, counters, settings]
  )
  const row = toCamel(rows[0]) as Record<string, unknown>
  if (typeof row.counters === 'string') {
    try { row.counters = JSON.parse(row.counters) } catch { row.counters = [] }
  }
  row.settings = cleanPosSettings(rows[0].settings)
  res.json(row)
})

/** GET /api/pos/sessions */
router.get('/sessions', async (req, res) => {
  const tenantId = req.user!.tenantId
  const { rows } = await pool.query(
    'SELECT * FROM pos_cash_sessions WHERE tenant_id = $1 ORDER BY opened_at DESC', [tenantId]
  )
  res.json(rows.map(toCamel))
})

/** POST /api/pos/sessions — open a shift for the signed-in cashier */
router.post('/sessions', requireRole(...POS_ROLES), async (req, res) => {
  const tenantId = req.user!.tenantId
  const b = req.body ?? {}
  const opening = Number(b.openingBalance ?? 0)
  if (!Number.isFinite(opening) || opening < 0) throw new RuleError('Enter the cash in the drawer (0 or more).')
  if (tooBig(opening)) throw new RuleError('The opening cash can have at most 8 digits.')
  const counterId = Number(b.counterId) || null
  const cashierId = req.user!.userId
  const cashierName = String(b.cashierName ?? req.user!.name ?? req.user!.email).slice(0, 120)
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`pos_shift:${tenantId}`])
    // One open shift per counter, and one per cashier
    const { rows: [busy] } = await client.query(
      `SELECT id, cashier_name, counter_name FROM pos_cash_sessions
        WHERE tenant_id = $1 AND status = 'Open' AND (cashier_id = $2 OR ($3::int IS NOT NULL AND counter_id = $3)) LIMIT 1`,
      [tenantId, cashierId, counterId])
    if (busy) throw new RuleError(`${busy.counter_name || 'This register'} already has an open shift (${busy.cashier_name || 'another cashier'}) — close it first.`)
    const { rows } = await client.query(
      `INSERT INTO pos_cash_sessions (tenant_id, cashier_id, cashier_name, opening_balance, counter_id, counter_name, status)
       VALUES ($1,$2,$3,$4,$5,$6,'Open') RETURNING *`,
      [tenantId, cashierId, cashierName, r2(opening), counterId, counterId ? String(b.counterName ?? '').slice(0, 80) || null : null])
    await client.query('COMMIT')
    // Tell the register whether the Admins get an email (sent after the response — never holds it up)
    const notify = await posMailPlan(tenantId, 'opened').catch(() => null)
    res.status(201).json({ ...toCamel(rows[0]), notify })
    void notifyPosSession(tenantId, rows[0].id as number, 'opened')
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {})
    throw err
  } finally {
    client.release()
  }
})

/**
 * PUT /api/pos/sessions/:id/close — { closingBalance, notes }
 * Expected cash = opening cash + the cash taken on this shift's bills (split payments counted
 * by their parts), worked out here from the bills rather than taken from the screen.
 */
router.put('/sessions/:id/close', requireRole(...POS_ROLES), async (req, res) => {
  const tenantId = req.user!.tenantId
  const b = req.body ?? {}
  const closing = Number(b.closingBalance)
  if (!Number.isFinite(closing) || closing < 0) throw new RuleError('Enter the cash counted in the drawer (0 or more).')
  if (tooBig(closing)) throw new RuleError('The cash counted can have at most 8 digits.')
  const { rows: [open] } = await pool.query<SessionRow>(`SELECT * FROM pos_cash_sessions WHERE id = $1 AND tenant_id = $2`, [req.params.id, tenantId])
  if (!open) { res.status(404).json({ error: 'Session not found' }); return }
  if (open.status !== 'Open') throw new RuleError('This register is already closed.')
  const expected = summarise(open, await sessionBills(pool, tenantId, { ...open, closed_at: new Date().toISOString() })).expected
  const { rows } = await pool.query(
    `UPDATE pos_cash_sessions SET
       status = 'Closed', closed_at = NOW(),
       closing_balance = $1::numeric, expected_balance = $2::numeric,
       difference = $1::numeric - $2::numeric, notes = $3
     WHERE id = $4 AND tenant_id = $5 AND status = 'Open' RETURNING *`,
    [closing, expected, String(b.notes ?? '').slice(0, 2000), req.params.id, tenantId]
  )
  if (!rows[0]) throw new RuleError('This register is already closed.')
  // The closing summary with every bill is emailed after the response; the register is told if it will be
  const notify = await posMailPlan(tenantId, 'closed').catch(() => null)
  res.json({ ...toCamel(rows[0]), notify })
  void notifyPosSession(tenantId, rows[0].id as number, 'closed')
})

/** GET /api/pos/sessions/:id/summary — the shift's bills and totals (what the closing email contains) */
router.get('/sessions/:id/summary', async (req, res) => {
  const tenantId = req.user!.tenantId
  const { rows: [s] } = await pool.query<SessionRow>('SELECT * FROM pos_cash_sessions WHERE id = $1 AND tenant_id = $2', [req.params.id, tenantId])
  if (!s) { res.status(404).json({ error: 'Session not found' }); return }
  const sum = summarise(s, await sessionBills(pool, tenantId, s))
  res.json({ bills: sum.paid.length, voided: sum.voided.length, byMethod: sum.byMethod, total: sum.total, expected: sum.expected })
})

export default router
