/**
 * Header search — GET /api/search?q=text
 * One request, five groups (newest first, a few each): sales documents, purchase documents,
 * products, customers and vendors of the signed-in organisation.
 */
import { Router } from 'express'
import pool from '../db.js'
import { authenticate } from '../middleware/auth.js'

const router = Router()
router.use(authenticate)

const LIMIT = 6

/** Sales documents: number or customer name (POS sales are sales invoices too) */
const SALES_SQL = `
  SELECT * FROM (
    SELECT 'sinv' AS kind, i.id, i.sinv_no AS no, i.date::text AS date, i.grand_total::float AS amount, i.status, c.name AS party
      FROM sales_invoices i LEFT JOIN customers c ON c.id = i.customer_id
     WHERE i.tenant_id = $1 AND i.deleted_at IS NULL AND (i.sinv_no ILIKE $2 OR c.name ILIKE $2)
    UNION ALL
    SELECT 'prop', p.id, p.prop_no, p.date::text, p.grand_total::float, p.status, COALESCE(c.name, '') || CASE WHEN p.subject <> '' THEN ' · ' || p.subject ELSE '' END
      FROM proposals p LEFT JOIN customers c ON c.id = p.customer_id
     WHERE p.tenant_id = $1 AND p.deleted_at IS NULL AND (p.prop_no ILIKE $2 OR p.subject ILIKE $2 OR c.name ILIKE $2)
    UNION ALL
    SELECT 'dv', d.id, d.dv_no, d.date::text, d.amount::float, d.status, c.name
      FROM delivery_vouchers d LEFT JOIN customers c ON c.id = d.customer_id
     WHERE d.tenant_id = $1 AND d.deleted_at IS NULL AND (d.dv_no ILIKE $2 OR c.name ILIKE $2)
    UNION ALL
    SELECT 'cn', n.id, n.cn_no, n.date::text, n.amount::float, n.status, c.name
      FROM credit_notes n LEFT JOIN customers c ON c.id = n.customer_id
     WHERE n.tenant_id = $1 AND n.deleted_at IS NULL AND (n.cn_no ILIKE $2 OR c.name ILIKE $2)
    UNION ALL
    SELECT 'pi', f.id, f.pi_no, f.date::text, f.grand_total::float, f.status, c.name
      FROM proforma_invoices f LEFT JOIN customers c ON c.id = f.customer_id
     WHERE f.tenant_id = $1 AND f.deleted_at IS NULL AND (f.pi_no ILIKE $2 OR c.name ILIKE $2)
  ) s ORDER BY date DESC, id DESC LIMIT ${LIMIT}`

/** Purchase documents: number or vendor name */
const PURCHASE_SQL = `
  SELECT * FROM (
    SELECT 'pr' AS kind, r.id, r.pr_no AS no, r.date::text AS date, r.grand_total::float AS amount, r.status, COALESCE(r.requested_by, '') AS party
      FROM purchase_requests r
     WHERE r.tenant_id = $1 AND r.deleted_at IS NULL AND (r.pr_no ILIKE $2 OR r.requested_by ILIKE $2)
    UNION ALL
    SELECT 'pq', q.id, q.pq_no, q.date::text, q.grand_total::float, q.status, v.name
      FROM purchase_quotations q LEFT JOIN vendors v ON v.id = q.vendor_id
     WHERE q.tenant_id = $1 AND q.deleted_at IS NULL AND (q.pq_no ILIKE $2 OR v.name ILIKE $2)
    UNION ALL
    SELECT 'po', o.id, o.pf_po_no, o.date::text, o.grand_total::float, o.status, v.name
      FROM purchase_flow_orders o LEFT JOIN vendors v ON v.id = o.vendor_id
     WHERE o.tenant_id = $1 AND o.deleted_at IS NULL AND (o.pf_po_no ILIKE $2 OR v.name ILIKE $2)
    UNION ALL
    SELECT 'grn', g.id, g.grn_no, g.date::text, g.grand_total::float, g.status, v.name
      FROM grns g LEFT JOIN vendors v ON v.id = g.vendor_id
     WHERE g.tenant_id = $1 AND g.deleted_at IS NULL AND (g.grn_no ILIKE $2 OR v.name ILIKE $2)
    UNION ALL
    SELECT 'pinv', i.id, i.pinv_no, i.date::text, i.grand_total::float, i.status, v.name
      FROM purchase_invoices i LEFT JOIN vendors v ON v.id = i.vendor_id
     WHERE i.tenant_id = $1 AND i.deleted_at IS NULL AND (i.pinv_no ILIKE $2 OR v.name ILIKE $2)
    UNION ALL
    SELECT 'dn', n.id, n.dn_no, n.date::text, n.grand_total::float, n.status, v.name
      FROM debit_notes n LEFT JOIN vendors v ON v.id = n.vendor_id
     WHERE n.tenant_id = $1 AND n.deleted_at IS NULL AND (n.dn_no ILIKE $2 OR v.name ILIKE $2)
  ) s ORDER BY date DESC, id DESC LIMIT ${LIMIT}`

const PRODUCT_SQL = `
  SELECT id, code, name, type, unit, hsn, stock_qty::float AS stock, selling_price::float AS price, status
    FROM products
   WHERE tenant_id = $1 AND deleted_at IS NULL AND (name ILIKE $2 OR code ILIKE $2 OR hsn ILIKE $2)
   ORDER BY (name ILIKE $3) DESC, name LIMIT ${LIMIT}`

const PARTY_COLS = `id, code, name, contact, phone, email, gst_no AS gstin, status`
const PARTY_WHERE = `(name ILIKE $2 OR code ILIKE $2 OR contact ILIKE $2 OR phone ILIKE $2 OR email ILIKE $2 OR gst_no ILIKE $2)`

router.get('/', async (req, res, next) => {
  try {
    const q = String(req.query.q ?? '').trim().slice(0, 80)
    if (q.length < 2) { res.json({ sales: [], purchases: [], products: [], customers: [], vendors: [] }); return }
    const tenantId = req.user!.tenantId
    // Escape LIKE wildcards so "50%" or "A_B" are matched literally
    const like = `%${q.replace(/[\\%_]/g, m => '\\' + m)}%`
    const starts = `${q.replace(/[\\%_]/g, m => '\\' + m)}%`
    const [sales, purchases, products, customers, vendors] = await Promise.all([
      pool.query(SALES_SQL, [tenantId, like]),
      pool.query(PURCHASE_SQL, [tenantId, like]),
      pool.query(PRODUCT_SQL, [tenantId, like, starts]),
      pool.query(`SELECT ${PARTY_COLS} FROM customers WHERE tenant_id = $1 AND deleted_at IS NULL AND ${PARTY_WHERE} ORDER BY (name ILIKE $3) DESC, name LIMIT ${LIMIT}`, [tenantId, like, starts]),
      pool.query(`SELECT ${PARTY_COLS} FROM vendors WHERE tenant_id = $1 AND deleted_at IS NULL AND ${PARTY_WHERE} ORDER BY (name ILIKE $3) DESC, name LIMIT ${LIMIT}`, [tenantId, like, starts]),
    ])
    res.json({ sales: sales.rows, purchases: purchases.rows, products: products.rows, customers: customers.rows, vendors: vendors.rows })
  } catch (err) { next(err) }
})

export default router
