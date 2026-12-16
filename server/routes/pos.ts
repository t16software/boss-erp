import { Router } from 'express'
import pool from '../db.js'
import { authenticate } from '../middleware/auth.js'
import { toCamel } from '../lib/transform.js'
import { RuleError, nextDocNo, todayStr } from '../lib/sales-rules.js'
import { insertSalesInvoice, cancelPosInvoice } from './sales-flow.js'
import { notifyPosSession, posMailPlan, sessionBills, summarise, type SessionRow } from '../lib/posSession.js'
import { checkPosDiscounts } from '../lib/discountPolicy.js'
import { cleanPosSettings, loadPosSettings } from '../lib/posSettings.js'

const router = Router()
router.use(authenticate)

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
  const { rows } = await pool.query(`${ORDER_SELECT} WHERE o.id = $1 AND o.tenant_id = $2`, [req.params.id, req.user!.tenantId])
  if (!rows[0]) { res.status(404).json({ error: 'Not found' }); return }
  res.json(presentOrder(rows[0]))
})

/**
 * POST /api/pos/orders — checkout. In ONE transaction: the order, its lines and a Paid sales
 * invoice (stock out, sale + GST + receipt in the ledger). Number and time are set here.
 */
router.post('/orders', async (req, res) => {
  const tenantId = req.user!.tenantId
  const { items, ...order } = req.body as Record<string, unknown> & { items?: Record<string, unknown>[] }
  const lines = Array.isArray(items) ? items : []
  if (lines.length === 0) throw new RuleError('The cart is empty.')
  for (const [n, it] of lines.entries()) {
    if (!it.productId || !String(it.productName ?? '').trim()) throw new RuleError(`Line ${n + 1}: product is missing.`)
    if (!(Number(it.qty) > 0)) throw new RuleError(`Line ${n + 1} (${it.productName}): quantity must be more than zero.`)
    if (!(Number(it.unitPrice) >= 0)) throw new RuleError(`Line ${n + 1} (${it.productName}): price can't be negative.`)
  }
  const grandTotal = Number(order.grandTotal)
  if (!(grandTotal >= 0)) throw new RuleError('Order total is invalid.')
  const lineSum = lines.reduce((s, it) => s + Number(it.total ?? 0), 0)
  const orderDisc = Number(order.orderDiscountAmt ?? 0)
  if (Math.abs(lineSum - orderDisc - grandTotal) > 1) throw new RuleError('Order total does not match its lines. Please re-open the cart and try again.')
  if (!order.paymentMethod) throw new RuleError('Payment method is required.')
  // POS → Config: only the payment methods the store takes; split only when it is allowed
  const settings = await loadPosSettings(tenantId)
  const takes = (m: unknown) => settings.paymentMethods.includes(String(m) as never)
  if (!takes(order.paymentMethod)) throw new RuleError(`${String(order.paymentMethod)} payments are turned off in POS → Config.`)
  const splitMethod = /^\s*([A-Za-z ]+?)\s*:/.exec(String(order.splitPayment ?? ''))?.[1]
  if (splitMethod && (!settings.allowSplit || !takes(splitMethod))) throw new RuleError('Split payments with this method are turned off in POS → Config.')
  // Discount policy (Business Control → Discounts): line discounts and the bill discount
  await checkPosDiscounts(tenantId, lines, orderDisc, lineSum)

  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    const orderNo = await nextDocNo(client, 'pos_orders', 'order_no', tenantId, null, 'POS-')
    // The sale's branch: the one asked for if it is an active branch, else the organisation's first active branch
    const { rows: br } = await client.query(
      `SELECT code FROM branches WHERE tenant_id = $1 AND status = 'Active' ORDER BY (code = $2) DESC, id LIMIT 1`,
      [tenantId, String(order.branchCode ?? '')])
    const branchCode: string = br[0]?.code ?? ''
    // The cashier's open shift (register session) — its closing summary lists this bill
    const cashierId = order.cashierId ?? req.user!.userId
    const { rows: [shift] } = await client.query(
      `SELECT id FROM pos_cash_sessions WHERE tenant_id = $1 AND cashier_id = $2 AND status = 'Open' ORDER BY opened_at DESC LIMIT 1`, [tenantId, cashierId])
    const { rows } = await client.query(
      `INSERT INTO pos_orders
        (tenant_id, order_no, date, customer_id, customer_name, cashier_id,
         subtotal, total_discount, total_tax, grand_total, order_discount_amt,
         amount_paid, change_amt, payment_method, split_payment, status, branch_code, note, session_id)
       VALUES ($1,$2,NOW(),$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,'Paid',$15,$16,$17)
       RETURNING id`,
      [tenantId, orderNo, order.customerId ?? null, order.customerName ?? 'Walk-in Customer',
       order.cashierId ?? req.user!.userId, order.subtotal ?? 0, order.totalDiscount ?? 0, order.totalTax ?? 0, grandTotal,
       orderDisc, order.amountPaid ?? grandTotal, order.change ?? 0, order.paymentMethod,
       order.splitPayment ?? null, branchCode, order.note ?? null, shift?.id ?? null])
    const orderId = rows[0].id as number
    for (const [i, it] of lines.entries()) {
      await client.query(
        `INSERT INTO pos_order_items
          (order_id, product_id, product_code, product_name, unit, qty, unit_price,
           discount_pct, tax_pct, discount_amount, tax_amount, total, sort_order)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
        [orderId, it.productId, it.productCode ?? '', it.productName, it.unit ?? 'Nos', it.qty,
         it.unitPrice, it.discountPct ?? 0, it.taxPct ?? 0, it.discountAmount ?? 0, it.taxAmount ?? 0, it.total ?? 0, i])
    }

    // The sale itself: a Paid invoice numbered like the order (POS = paid on the spot)
    const today = todayStr()
    await insertSalesInvoice(client, tenantId, {
      sinvNo: orderNo, posOrderId: orderId, dvId: null, customerId: order.customerId ?? null,
      branchCode, date: today, dueDate: today, status: 'Paid',
      subtotal: order.subtotal ?? 0, totalDiscount: order.totalDiscount ?? 0, totalTax: order.totalTax ?? 0, grandTotal,
      gstType: order.gstType === 'igst' ? 'igst' : 'cgst_sgst',
      items: lines.map(it => ({
        productId: it.productId, productName: it.productName, unit: it.unit ?? 'Nos', qty: Number(it.qty),
        unitPrice: Number(it.unitPrice), discountPct: Number(it.discountPct ?? 0), taxPct: Number(it.taxPct ?? 0),
        amount: Number(it.qty) * Number(it.unitPrice), discountAmount: Number(it.discountAmount ?? 0),
        taxAmount: Number(it.taxAmount ?? 0), total: Number(it.total ?? 0),
      })),
      notes: `POS Order: ${orderNo}${order.customerName ? ` — ${order.customerName}` : ''}`,
      updatedBy: req.user!.email,
    })
    await client.query('COMMIT')
    const { rows: saved } = await pool.query(`${ORDER_SELECT} WHERE o.id = $1`, [orderId])
    res.status(201).json(presentOrder(saved[0]))
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {})
    throw err
  } finally {
    client.release()
  }
})

/** PATCH /api/pos/orders/:id/void — void a sale: invoice cancelled, stock returned, ledger reversed */
router.patch('/orders/:id/void', async (req, res) => {
  const tenantId = req.user!.tenantId
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    const { rows } = await client.query('SELECT status FROM pos_orders WHERE id = $1 AND tenant_id = $2 FOR UPDATE', [req.params.id, tenantId])
    if (!rows[0]) { await client.query('ROLLBACK'); res.status(404).json({ error: 'Not found' }); return }
    if (rows[0].status !== 'Void') {
      await cancelPosInvoice(client, tenantId, Number(req.params.id))
      await client.query(`UPDATE pos_orders SET status = 'Void' WHERE id = $1`, [req.params.id])
    }
    await client.query('COMMIT')
    const { rows: saved } = await pool.query(`${ORDER_SELECT} WHERE o.id = $1`, [req.params.id])
    res.json(presentOrder(saved[0]))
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
router.put('/config', async (req, res) => {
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

/** POST /api/pos/sessions */
router.post('/sessions', async (req, res) => {
  const tenantId = req.user!.tenantId
  const b = req.body
  // One open shift per counter (or per cashier when there are no counters)
  const { rows: [busy] } = await pool.query(
    `SELECT id, cashier_name, counter_name FROM pos_cash_sessions
      WHERE tenant_id = $1 AND status = 'Open' AND (CASE WHEN $2::int IS NULL THEN cashier_id = $3::int ELSE counter_id = $2::int END) LIMIT 1`,
    [tenantId, b.counterId ?? null, b.cashierId ?? null])
  if (busy) throw new RuleError(`${busy.counter_name || 'This register'} already has an open shift (${busy.cashier_name || 'another cashier'}) — close it first.`)
  const { rows } = await pool.query(
    `INSERT INTO pos_cash_sessions (tenant_id, cashier_id, cashier_name, opening_balance, counter_id, counter_name, status)
     VALUES ($1,$2,$3,$4,$5,$6,'Open') RETURNING *`,
    [tenantId, b.cashierId, b.cashierName, b.openingBalance ?? 0, b.counterId ?? null, b.counterName ?? null]
  )
  // Tell the register whether the Admins get an email (sent after the response — never holds it up)
  const notify = await posMailPlan(tenantId, 'opened').catch(() => null)
  res.status(201).json({ ...toCamel(rows[0]), notify })
  void notifyPosSession(tenantId, rows[0].id as number, 'opened')
})

/**
 * PUT /api/pos/sessions/:id/close — { closingBalance, notes }
 * Expected cash = opening cash + the cash taken on this shift's bills (split payments counted
 * by their parts), worked out here from the bills rather than taken from the screen.
 */
router.put('/sessions/:id/close', async (req, res) => {
  const tenantId = req.user!.tenantId
  const b = req.body ?? {}
  const closing = Number(b.closingBalance)
  if (!Number.isFinite(closing) || closing < 0) throw new RuleError('Enter the cash counted in the drawer (0 or more).')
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
