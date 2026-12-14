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
  const where = id ? 'po.tenant_id = $1 AND po.id = $2' : 'po.tenant_id = $1'
  const params = id ? [tenantId, id] : [tenantId]
  const { rows } = await pool.query(`
    SELECT
      po.id, po.tenant_id, po.po_no, po.date, po.vendor_id, po.status,
      po.branch_code, po.subtotal, po.total_tax, po.grand_total, po.notes, po.gst_type,
      COALESCE(
        json_agg(
          json_build_object(
            'id',          poi.id,
            'productName', poi.product_name,
            'qty',         poi.qty,
            'unit',        poi.unit,
            'unitPrice',   poi.unit_price,
            'taxPct',      poi.tax_pct,
            'amount',      poi.amount,
            'taxAmount',   poi.tax_amount,
            'total',       poi.total
          ) ORDER BY poi.sort_order
        ) FILTER (WHERE poi.id IS NOT NULL),
        '[]'::json
      ) AS items
    FROM purchase_orders po
    LEFT JOIN purchase_order_items poi ON poi.po_id = po.id
    WHERE ${where}
    GROUP BY po.id
    ORDER BY po.date DESC`, params)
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
    const poNo = await nextDocNo(client, 'purchase_orders', 'po_no', tenantId, o.poNo, 'PO-', 5)
    const { rows } = await client.query(
      `INSERT INTO purchase_orders
        (tenant_id, po_no, date, vendor_id, status, branch_code, subtotal, total_tax, grand_total, notes, gst_type)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id`,
      [tenantId, poNo, o.date, o.vendorId, o.status ?? 'Draft',
       o.branchCode ?? '', o.subtotal ?? 0, o.totalTax ?? 0, o.grandTotal ?? 0, o.notes ?? '', o.gstType ?? 'cgst_sgst']
    )
    const poId = rows[0].id as number
    for (let i = 0; i < items.length; i++) {
      const it = items[i] as Record<string, unknown>
      await client.query(
        `INSERT INTO purchase_order_items
          (po_id, product_name, qty, unit, unit_price, tax_pct, amount, tax_amount, total, sort_order)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
        [poId, it.productName, it.qty, it.unit, it.unitPrice, it.taxPct ?? 0,
         it.amount ?? 0, it.taxAmount ?? 0, it.total ?? 0, i]
      )
    }
    await client.query('COMMIT')
    const [created] = await fetchOrders(tenantId, poId)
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
  const poId = Number(req.params.id)
  const { items = [], ...o } = req.body as Record<string, unknown> & { items?: unknown[] }
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    await client.query(
      `UPDATE purchase_orders SET
        po_no=$3, date=$4, vendor_id=$5, status=$6, branch_code=$7,
        subtotal=$8, total_tax=$9, grand_total=$10, notes=$11, gst_type=$12
       WHERE id=$1 AND tenant_id=$2`,
      [poId, tenantId, o.poNo, o.date, o.vendorId, o.status,
       o.branchCode ?? '', o.subtotal ?? 0, o.totalTax ?? 0, o.grandTotal ?? 0, o.notes ?? '', o.gstType ?? 'cgst_sgst']
    )
    await client.query('DELETE FROM purchase_order_items WHERE po_id = $1', [poId])
    for (let i = 0; i < items.length; i++) {
      const it = items[i] as Record<string, unknown>
      await client.query(
        `INSERT INTO purchase_order_items
          (po_id, product_name, qty, unit, unit_price, tax_pct, amount, tax_amount, total, sort_order)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
        [poId, it.productName, it.qty, it.unit, it.unitPrice, it.taxPct ?? 0,
         it.amount ?? 0, it.taxAmount ?? 0, it.total ?? 0, i]
      )
    }
    await client.query('COMMIT')
    const [updated] = await fetchOrders(tenantId, poId)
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
    'DELETE FROM purchase_orders WHERE id = $1 AND tenant_id = $2',
    [req.params.id, tenantId]
  )
  if (!rowCount) { res.status(404).json({ error: 'Not found' }); return }
  res.status(204).end()
})

export default router
