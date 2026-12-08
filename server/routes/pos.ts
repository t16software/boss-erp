import { Router } from 'express'
import pool from '../db.js'
import { authenticate } from '../middleware/auth.js'
import { toCamel } from '../lib/transform.js'
import { RuleError, nextDocNo, todayStr } from '../lib/sales-rules.js'
import { insertSalesInvoice, cancelPosInvoice } from './sales-flow.js'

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

  const client = await pool.connect()
  try {
    await client.query('BEGIN')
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
         amount_paid, change_amt, payment_method, split_payment, status, branch_code, note)
       VALUES ($1,$2,NOW(),$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,'Paid',$15,$16)
       RETURNING id`,
      [tenantId, orderNo, order.customerId ?? null, order.customerName ?? 'Walk-in Customer',
       order.cashierId ?? req.user!.userId, order.subtotal ?? 0, order.totalDiscount ?? 0, order.totalTax ?? 0, grandTotal,
       orderDisc, order.amountPaid ?? grandTotal, order.change ?? 0, order.paymentMethod,
       order.splitPayment ?? null, branchCode, order.note ?? null])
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
  res.json(row)
})

/** PUT /api/pos/config */
router.put('/config', async (req, res) => {
  const tenantId = req.user!.tenantId
  const b = req.body
  const counters = Array.isArray(b.counters) ? JSON.stringify(b.counters) : '[]'
  const { rows } = await pool.query(
    `INSERT INTO pos_config (tenant_id, upi_vpa, upi_name, upi_description, receipt_footer, allow_cash_discount, require_customer, counters)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
     ON CONFLICT (tenant_id) DO UPDATE SET
       upi_vpa = EXCLUDED.upi_vpa, upi_name = EXCLUDED.upi_name,
       upi_description = EXCLUDED.upi_description, receipt_footer = EXCLUDED.receipt_footer,
       allow_cash_discount = EXCLUDED.allow_cash_discount, require_customer = EXCLUDED.require_customer,
       counters = EXCLUDED.counters,
       updated_at = NOW()
     RETURNING *`,
    [tenantId, b.upiVpa ?? '', b.upiName ?? '', b.upiDescription ?? '', b.receiptFooter ?? '', b.allowCashDiscount ?? false, b.requireCustomer ?? false, counters]
  )
  const row = toCamel(rows[0]) as Record<string, unknown>
  if (typeof row.counters === 'string') {
    try { row.counters = JSON.parse(row.counters) } catch { row.counters = [] }
  }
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
  const { rows } = await pool.query(
    `INSERT INTO pos_cash_sessions (tenant_id, cashier_id, cashier_name, opening_balance, counter_id, counter_name, status)
     VALUES ($1,$2,$3,$4,$5,$6,'Open') RETURNING *`,
    [tenantId, b.cashierId, b.cashierName, b.openingBalance ?? 0, b.counterId ?? null, b.counterName ?? null]
  )
  res.status(201).json(toCamel(rows[0]))
})

/** PUT /api/pos/sessions/:id/close */
router.put('/sessions/:id/close', async (req, res) => {
  const tenantId = req.user!.tenantId
  const b = req.body
  const { rows } = await pool.query(
    `UPDATE pos_cash_sessions SET
       status = 'Closed', closed_at = NOW(),
       closing_balance = $1, expected_balance = $2,
       difference = $1 - $2, notes = $3
     WHERE id = $4 AND tenant_id = $5 RETURNING *`,
    [b.closingBalance ?? 0, b.expectedBalance ?? 0, b.notes ?? '', req.params.id, tenantId]
  )
  if (!rows[0]) { res.status(404).json({ error: 'Session not found' }); return }
  res.json(toCamel(rows[0]))
})

export default router
