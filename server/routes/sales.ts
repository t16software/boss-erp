import { Router } from 'express'
import pool from '../db.js'
import { authenticate } from '../middleware/auth.js'
import { toCamel } from '../lib/transform.js'
import { limitInvoices } from '../middleware/planLimits.js'
import { nextDocNo } from '../lib/sales-rules.js'

const router = Router()
router.use(authenticate)

/** Fetch orders with aggregated items */
async function fetchOrders(tenantId: number, id?: number) {
  const where = id ? 'so.tenant_id = $1 AND so.id = $2' : 'so.tenant_id = $1'
  const params = id ? [tenantId, id] : [tenantId]
  const { rows } = await pool.query(`
    SELECT
      so.id, so.tenant_id, so.so_no, so.date, so.customer_id, so.status,
      so.branch_code, so.subtotal, so.total_discount, so.total_tax, so.grand_total, so.notes,
      COALESCE(
        json_agg(
          json_build_object(
            'id',             soi.id,
            'productName',    soi.product_name,
            'qty',            soi.qty,
            'unit',           soi.unit,
            'unitPrice',      soi.unit_price,
            'discountPct',    soi.discount_pct,
            'taxPct',         soi.tax_pct,
            'amount',         soi.amount,
            'discountAmount', soi.discount_amount,
            'taxAmount',      soi.tax_amount,
            'total',          soi.total
          ) ORDER BY soi.sort_order
        ) FILTER (WHERE soi.id IS NOT NULL),
        '[]'::json
      ) AS items
    FROM sales_orders so
    LEFT JOIN sales_order_items soi ON soi.so_id = so.id
    WHERE ${where}
    GROUP BY so.id
    ORDER BY so.date DESC`, params)
  return rows.map(r => ({ ...toCamel(r), items: r.items ?? [] }))
}

router.get('/', async (req, res) => {
  const list = await fetchOrders(req.user!.tenantId)
  res.json(list)
})

router.get('/:id', async (req, res) => {
  const [order] = await fetchOrders(req.user!.tenantId, Number(req.params.id))
  if (!order) { res.status(404).json({ error: 'Not found' }); return }
  res.json(order)
})

router.post('/', limitInvoices(), async (req, res) => {
  const tenantId = req.user!.tenantId
  const { items = [], ...o } = req.body as Record<string, unknown> & { items?: unknown[] }
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    const soNo = await nextDocNo(client, 'sales_orders', 'so_no', tenantId, o.soNo, 'SO-', 5)
    const { rows } = await client.query(
      `INSERT INTO sales_orders
        (tenant_id, so_no, date, customer_id, status, branch_code,
         subtotal, total_discount, total_tax, grand_total, notes)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id`,
      [tenantId, soNo, o.date, o.customerId, o.status ?? 'Draft',
       o.branchCode ?? '', o.subtotal ?? 0, o.totalDiscount ?? 0,
       o.totalTax ?? 0, o.grandTotal ?? 0, o.notes ?? '']
    )
    const soId = rows[0].id as number
    for (let i = 0; i < items.length; i++) {
      const it = items[i] as Record<string, unknown>
      await client.query(
        `INSERT INTO sales_order_items
          (so_id, product_name, qty, unit, unit_price, discount_pct, tax_pct,
           amount, discount_amount, tax_amount, total, sort_order)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
        [soId, it.productName, it.qty, it.unit, it.unitPrice,
         it.discountPct ?? 0, it.taxPct ?? 0, it.amount ?? 0,
         it.discountAmount ?? 0, it.taxAmount ?? 0, it.total ?? 0, i]
      )
    }
    await client.query('COMMIT')
    const [created] = await fetchOrders(tenantId, soId)
    res.status(201).json(created)
  } catch (err) {
    await client.query('ROLLBACK')
    throw err
  } finally {
    client.release()
  }
})

router.put('/:id', async (req, res) => {
  const tenantId = req.user!.tenantId
  const soId = Number(req.params.id)
  const { items = [], ...o } = req.body as Record<string, unknown> & { items?: unknown[] }
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    await client.query(
      `UPDATE sales_orders SET
        so_no=$3, date=$4, customer_id=$5, status=$6, branch_code=$7,
        subtotal=$8, total_discount=$9, total_tax=$10, grand_total=$11, notes=$12
       WHERE id=$1 AND tenant_id=$2`,
      [soId, tenantId, o.soNo, o.date, o.customerId, o.status,
       o.branchCode ?? '', o.subtotal ?? 0, o.totalDiscount ?? 0,
       o.totalTax ?? 0, o.grandTotal ?? 0, o.notes ?? '']
    )
    await client.query('DELETE FROM sales_order_items WHERE so_id = $1', [soId])
    for (let i = 0; i < items.length; i++) {
      const it = items[i] as Record<string, unknown>
      await client.query(
        `INSERT INTO sales_order_items
          (so_id, product_name, qty, unit, unit_price, discount_pct, tax_pct,
           amount, discount_amount, tax_amount, total, sort_order)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
        [soId, it.productName, it.qty, it.unit, it.unitPrice,
         it.discountPct ?? 0, it.taxPct ?? 0, it.amount ?? 0,
         it.discountAmount ?? 0, it.taxAmount ?? 0, it.total ?? 0, i]
      )
    }
    await client.query('COMMIT')
    const [updated] = await fetchOrders(tenantId, soId)
    if (!updated) { res.status(404).json({ error: 'Not found' }); return }
    res.json(updated)
  } catch (err) {
    await client.query('ROLLBACK')
    throw err
  } finally {
    client.release()
  }
})

router.delete('/:id', async (req, res) => {
  const tenantId = req.user!.tenantId
  const { rowCount } = await pool.query(
    'DELETE FROM sales_orders WHERE id = $1 AND tenant_id = $2',
    [req.params.id, tenantId]
  )
  if (!rowCount) { res.status(404).json({ error: 'Not found' }); return }
  res.status(204).end()
})

export default router
