/**
 * Purchase Flow routes
 *
 * Requests, Quotations, Orders → generic CRUD (no side effects)
 * GRNs                         → custom: stock in on "Received"/"Partial", removed on "Cancelled"
 * Purchase Invoices            → custom: payable + input GST ledger when Posted/Paid/Overdue,
 *                                stock in when not raised against a GRN, vendor payment on "Paid"
 * Debit Notes                  → custom: payable reduction when Issued/Settled (+ stock return when
 *                                "returnStock" — off for a price-only note), refund received on "Settled"
 *
 * Booked documents can't be edited or deleted — they must be cancelled, which reverses
 * their stock / ledger effects (see lib/purchase-effects.ts). Mirrors sales-flow.ts.
 */
import { Router } from 'express'
import type { Request, Response } from 'express'
import type { PoolClient } from 'pg'
import pool from '../db.js'
import { crudRouter } from '../lib/crud.js'
import { assignDocNo } from '../lib/assignDocNo.js'
import { authenticate } from '../middleware/auth.js'
import { toCamel } from '../lib/transform.js'
import {
  purchaseLines, postStockIn, postPurchaseReturn, reversePurchaseStock,
  postPurchaseInvoiceLedger, postVendorPayment, reverseVendorPayment,
  postDebitNoteLedger, postDebitNoteRefund, reverseDebitNoteRefund, addNewPurchaseProducts,
} from '../lib/purchase-effects.js'
import { stockedProducts, cashBankAccounts, moneyAccount, paymentDate } from '../lib/sales-effects.js'
import { wholeRupeeLines } from '../lib/wholeRupee.js'
import { limitInvoices } from '../middleware/planLimits.js'
import { keepInternalNotes } from '../lib/internalNotes.js'
import {
  RuleError, assertTransition, nextDocNo, reverseVoucher, isVoucherOpen,
  sqlDate, todayStr, assertDate, termsToDays, addDays, computeTotals,
} from '../lib/sales-rules.js'

const router = Router()
router.use(authenticate)
// Internal notes (team only — never on the PDF / email): kept whichever route saves the document
for (const [path, table] of [['/requests', 'purchase_requests'], ['/quotations', 'purchase_quotations'], ['/orders', 'purchase_flow_orders'],
  ['/grns', 'grns'], ['/invoices', 'purchase_invoices'], ['/debit-notes', 'debit_notes']] as const) router.use(path, keepInternalNotes(table))

router.use('/requests',    crudRouter({ table: 'purchase_requests',    preCreate: assignDocNo('purchase_requests', 'pr_no', 'docNo', 'PR-'), softDelete: true, orderBy: 'date DESC', searchColumns: ['pr_no'],    columnMap: { pr_no: 'docNo', requested_by: 'requester', branch_code: 'branchCode', total_tax: 'totalTax', grand_total: 'grandTotal', gst_type: 'gstType' } }))
router.use('/quotations',  crudRouter({ table: 'purchase_quotations',  preCreate: assignDocNo('purchase_quotations', 'pq_no', 'docNo', 'RFQ-'), softDelete: true, orderBy: 'date DESC', searchColumns: ['pq_no'],    columnMap: { pq_no: 'docNo', vendor_id: 'vendorId', branch_code: 'branchCode', total_tax: 'totalTax', grand_total: 'grandTotal', gst_type: 'gstType' } }))
router.use('/orders',      crudRouter({ table: 'purchase_flow_orders', preCreate: assignDocNo('purchase_flow_orders', 'pf_po_no', 'docNo', 'PO-'), softDelete: true, orderBy: 'date DESC', searchColumns: ['pf_po_no'], columnMap: { pf_po_no: 'docNo', vendor_id: 'vendorId', branch_code: 'branchCode', total_tax: 'totalTax', grand_total: 'grandTotal', gst_type: 'gstType' } }))

// ── Lifecycle rules ───────────────────────────────────────────────────────────

type Transitions = Record<string, string[]>
const GRN_TRANSITIONS: Transitions = {
  Draft: ['Received', 'Partial', 'Cancelled'], Partial: ['Received', 'Cancelled'], Received: ['Cancelled'], Cancelled: [],
}
const PINV_TRANSITIONS: Transitions = {
  Draft: ['Posted', 'Paid', 'Cancelled'], Posted: ['Paid', 'Overdue', 'Cancelled'], Overdue: ['Paid', 'Posted', 'Cancelled'],
  Paid: ['Posted'], Cancelled: [],
}
const DN_TRANSITIONS: Transitions = {
  Draft: ['Issued', 'Settled', 'Cancelled'], Issued: ['Settled', 'Cancelled'], Settled: ['Issued', 'Cancelled'], Cancelled: [],
}

type Kind = {
  key: 'grn' | 'invoice' | 'debit-note'
  label: string
  table: string
  noCol: string
  prefix: string
  linkCol: 'pf_po_id' | 'grn_id' | 'pinv_id'
  linkKey: 'pfPoId' | 'grnId' | 'pinvId'
  transitions: Transitions
  booked: string[]
}
const GRN:  Kind = { key: 'grn',        label: 'GRN',              table: 'grns',              noCol: 'grn_no',  prefix: 'GRN-',  linkCol: 'pf_po_id', linkKey: 'pfPoId', transitions: GRN_TRANSITIONS,  booked: ['Received', 'Partial'] }
const PINV: Kind = { key: 'invoice',    label: 'purchase invoice', table: 'purchase_invoices', noCol: 'pinv_no', prefix: 'PINV-', linkCol: 'grn_id',   linkKey: 'grnId',  transitions: PINV_TRANSITIONS, booked: ['Posted', 'Paid', 'Overdue'] }
const DN:   Kind = { key: 'debit-note', label: 'debit note',       table: 'debit_notes',       noCol: 'dn_no',   prefix: 'DN-',   linkCol: 'pinv_id',  linkKey: 'pinvId', transitions: DN_TRANSITIONS,   booked: ['Issued', 'Settled'] }

/** Stored row → the shape the Purchases page uses (docNo, vendorId, grandTotal, …) */
function present(kind: Kind, row: Record<string, unknown>) {
  const { [kind.noCol]: docNo, ...rest } = row
  return { ...toCamel(rest), docNo }
}

async function fetchDoc(kind: Kind, tenantId: number, id: number) {
  const { rows } = await pool.query(`SELECT * FROM ${kind.table} WHERE id = $1 AND tenant_id = $2`, [id, tenantId])
  return rows[0] ? present(kind, rows[0]) : null
}

type Content = {
  date: string; vendorId: number; branchCode: string; linkId: number | null; dueDate: string | null
  subtotal: number; totalTax: number; grandTotal: number; taxMode: string; gstType: string; items: unknown[]
  /** Debit note: the goods go back to the vendor (stock out). Always true for other documents. */
  returnStock: boolean
  /** Record payment: the cash / bank account and the date of the payment (invoice Paid) or refund (debit note Settled) */
  paidAccount?: unknown; paidDate?: unknown
}

/**
 * Goods returned on debit notes can't exceed what the invoice bought, product by product
 * (other returning debit notes on the same invoice count too).
 */
async function assertReturnWithinInvoice(client: PoolClient, tenantId: number, pinvId: number | null, items: unknown[], excludeId: number | null) {
  const returning = await stockedProducts(client, tenantId, purchaseLines(items))
  if (!returning.length || !pinvId) return   // services only: nothing leaves stock anyway
  const { rows: [inv] } = await client.query('SELECT pinv_no, items FROM purchase_invoices WHERE id = $1 AND tenant_id = $2', [pinvId, tenantId])
  if (!inv) return
  const bought = new Map((await stockedProducts(client, tenantId, purchaseLines(inv.items))).map(s => [s.product.id, s.qty]))
  const { rows: others } = await client.query(
    `SELECT items FROM debit_notes WHERE tenant_id = $1 AND pinv_id = $2 AND deleted_at IS NULL AND status <> 'Cancelled' AND return_stock
        AND ($3::int IS NULL OR id <> $3)`, [tenantId, pinvId, excludeId])
  const returned = new Map<number, number>()
  for (const o of others) for (const r of await stockedProducts(client, tenantId, purchaseLines(o.items))) returned.set(r.product.id, (returned.get(r.product.id) ?? 0) + r.qty)
  for (const { product, qty } of returning) {
    const boughtQty = bought.get(product.id) ?? 0
    if (!boughtQty) throw new RuleError(`${product.name} is not on invoice ${inv.pinv_no} — it can't be returned against it.`)
    const left = Math.round((boughtQty - (returned.get(product.id) ?? 0)) * 1000) / 1000
    if (qty > left + 1e-9) throw new RuleError(`${product.name}: ${qty} returned, but only ${Math.max(0, left)} of the ${boughtQty} bought on ${inv.pinv_no} can still be returned.`)
  }
}

/** Validate an editable document and derive its money fields from the line items */
async function prepare(client: PoolClient, kind: Kind, tenantId: number, b: Record<string, unknown>, docId: number | null): Promise<Content> {
  const date = assertDate(`${kind.label[0].toUpperCase()}${kind.label.slice(1)} date`, b.date)
  const vendorId = Number(b.vendorId ?? b.vendor_id ?? 0)
  if (!vendorId) throw new RuleError('Vendor is required.')
  const { rows: vend } = await client.query('SELECT payment_terms FROM vendors WHERE id = $1 AND tenant_id = $2', [vendorId, tenantId])
  if (!vend[0]) throw new RuleError('The selected vendor no longer exists.')

  const { rows: cfg } = await client.query('SELECT * FROM system_config WHERE tenant_id = $1', [tenantId])
  const taxMode = cfg[0]?.gst_enabled === false ? 'exempt' : (b.taxMode ?? b.tax_mode ?? 'exclusive')
  // Whole-rupee prices (Finance & Tax): unit prices rounded before the totals
  const money = computeTotals(cfg[0]?.whole_rupee_prices ? wholeRupeeLines(b.items) : b.items, taxMode)
  if (money.items.length === 0) throw new RuleError('Add at least one line item.')

  let dueDate: string | null = null
  if (kind === PINV) {
    const raw = b.dueDate ?? b.due_date
    dueDate = raw ? assertDate('Due date', raw) : addDays(date, termsToDays(vend[0].payment_terms))
    if (dueDate < date) throw new RuleError('Due date can\'t be before the invoice date.')
  }

  const linkId = Number(b[kind.linkKey] ?? b[kind.linkCol] ?? 0) || null
  if (linkId && kind === PINV) {
    const { rows } = await client.query('SELECT grn_no, status, vendor_id FROM grns WHERE id = $1 AND tenant_id = $2 AND deleted_at IS NULL', [linkId, tenantId])
    const g = rows[0]
    if (!g) throw new RuleError('The linked GRN no longer exists.')
    if (!GRN.booked.includes(g.status)) throw new RuleError(`GRN ${g.grn_no} is ${g.status} — only received goods can be invoiced.`)
    if (Number(g.vendor_id) !== vendorId) throw new RuleError(`GRN ${g.grn_no} belongs to a different vendor.`)
    const { rows: billed } = await client.query(
      `SELECT pinv_no FROM purchase_invoices WHERE tenant_id = $1 AND grn_id = $2 AND deleted_at IS NULL AND status <> 'Cancelled' AND ($3::int IS NULL OR id <> $3) LIMIT 1`,
      [tenantId, linkId, docId])
    if (billed[0]) throw new RuleError(`GRN ${g.grn_no} is already billed on ${billed[0].pinv_no}.`)
  }
  if (linkId && kind === DN) {
    const { rows } = await client.query('SELECT pinv_no, status, vendor_id, grand_total FROM purchase_invoices WHERE id = $1 AND tenant_id = $2 AND deleted_at IS NULL', [linkId, tenantId])
    const inv = rows[0]
    if (!inv) throw new RuleError('The linked purchase invoice no longer exists.')
    if (!PINV.booked.includes(inv.status)) throw new RuleError(`Invoice ${inv.pinv_no} is ${inv.status} — a debit note needs a posted invoice.`)
    if (Number(inv.vendor_id) !== vendorId) throw new RuleError(`Invoice ${inv.pinv_no} belongs to a different vendor.`)
    const { rows: used } = await client.query(
      `SELECT COALESCE(SUM(grand_total), 0) AS total FROM debit_notes
        WHERE tenant_id = $1 AND pinv_id = $2 AND deleted_at IS NULL AND status <> 'Cancelled' AND ($3::int IS NULL OR id <> $3)`,
      [tenantId, linkId, docId])
    const left = Number(inv.grand_total) - Number(used[0].total)
    if (money.grandTotal > left + 0.01) {
      throw new RuleError(`Debit notes can't exceed invoice ${inv.pinv_no}: ₹${left.toFixed(2)} is left to return on it.`)
    }
  }

  const returnStock = kind !== DN || (b.returnStock ?? b.return_stock) !== false
  if (kind === DN && returnStock) await assertReturnWithinInvoice(client, tenantId, linkId, money.items, docId)

  return {
    date, vendorId, branchCode: String(b.branchCode ?? b.branch_code ?? ''), linkId, dueDate,
    subtotal: money.subtotal, totalTax: money.totalTax, grandTotal: money.grandTotal,
    taxMode: money.taxMode, gstType: String(b.gstType ?? b.gst_type ?? 'cgst_sgst'), items: money.items, returnStock,
    paidAccount: b.paidAccount, paidDate: b.paidDate,
  }
}

/**
 * Stock / ledger / payment effects for a document moving prevStatus → newStatus.
 * Returns the products added to Products on the way (new items received on a GRN or a direct purchase invoice).
 */
async function applyEffects(client: PoolClient, kind: Kind, tenantId: number, docNo: string, prevStatus: string | null, newStatus: string, v: Content): Promise<string[]> {
  const lines = purchaseLines(v.items)
  const branch = v.branchCode
  const today = todayStr()
  // Goods coming in that are not in Products yet are added first, so their stock and cost are booked
  const receives = (kind === GRN && GRN.booked.includes(newStatus)) || (kind === PINV && PINV.booked.includes(newStatus) && !v.linkId)
  const added = receives ? await addNewPurchaseProducts(client, tenantId, v.items) : []

  if (kind === GRN) {
    if (GRN.booked.includes(newStatus)) await postStockIn(client, tenantId, docNo, v.date, branch, lines)
    else if (newStatus === 'Cancelled') await reversePurchaseStock(client, tenantId, docNo, 'Purchase Receipt')
    return added
  }

  if (kind === PINV) {
    const voucher = `PINV-${docNo}`
    if (PINV.booked.includes(newStatus)) {
      const { rowCount } = await client.query('SELECT 1 FROM ledger_entries WHERE tenant_id = $1 AND voucher_no = $2 LIMIT 1', [tenantId, voucher])
      if (!rowCount) await postPurchaseInvoiceLedger(client, tenantId, docNo, v.date, branch, v.grandTotal, v.totalTax, lines, v.gstType)
      if (!v.linkId) await postStockIn(client, tenantId, docNo, v.date, branch, lines)
      if (newStatus === 'Paid') await postVendorPayment(client, tenantId, docNo, paymentDate(v.paidDate, today, v.date), branch, v.grandTotal, await moneyAccount(client, tenantId, v.paidAccount))
      else if (prevStatus === 'Paid') await reverseVendorPayment(client, tenantId, docNo, today, branch)
    } else if (newStatus === 'Cancelled') {
      if (await isVoucherOpen(client, tenantId, voucher)) await reverseVoucher(client, tenantId, voucher, today, branch)
      if (!v.linkId) await reversePurchaseStock(client, tenantId, docNo, 'Purchase Receipt')
    }
    return added
  }

  const voucher = `DN-${docNo}`
  if (DN.booked.includes(newStatus)) {
    const { rowCount } = await client.query('SELECT 1 FROM ledger_entries WHERE tenant_id = $1 AND voucher_no = $2 LIMIT 1', [tenantId, voucher])
    // Price-only note: nothing leaves stock, so the whole credit goes to Purchases
    if (!rowCount) await postDebitNoteLedger(client, tenantId, docNo, v.date, branch, v.grandTotal, v.totalTax, v.returnStock ? lines : [], v.gstType)
    if (v.returnStock) await postPurchaseReturn(client, tenantId, docNo, v.date, branch, lines)
    if (newStatus === 'Settled') await postDebitNoteRefund(client, tenantId, docNo, paymentDate(v.paidDate, today, v.date), branch, v.grandTotal, await moneyAccount(client, tenantId, v.paidAccount))
    else if (prevStatus === 'Settled') await reverseDebitNoteRefund(client, tenantId, docNo, today, branch)
  } else if (newStatus === 'Cancelled') {
    if (prevStatus === 'Settled') await reverseDebitNoteRefund(client, tenantId, docNo, today, branch)
    if (await isVoucherOpen(client, tenantId, voucher)) await reverseVoucher(client, tenantId, voucher, today, branch)
    await reversePurchaseStock(client, tenantId, docNo, 'Purchase Return')
  }
  return added
}

/** A later document that depends on this one and must be cancelled first */
async function blockingChild(client: PoolClient | typeof pool, kind: Kind, tenantId: number, id: number) {
  if (kind === GRN) {
    const { rows } = await client.query(
      `SELECT pinv_no AS no FROM purchase_invoices WHERE tenant_id = $1 AND grn_id = $2 AND deleted_at IS NULL AND status <> 'Cancelled' LIMIT 1`, [tenantId, id])
    return rows[0] ? `Purchase invoice ${rows[0].no}` : null
  }
  if (kind === PINV) {
    const { rows } = await client.query(
      `SELECT dn_no AS no FROM debit_notes WHERE tenant_id = $1 AND pinv_id = $2 AND deleted_at IS NULL AND status <> 'Cancelled' LIMIT 1`, [tenantId, id])
    return rows[0] ? `Debit note ${rows[0].no}` : null
  }
  return null
}

const EXTRA: Record<Kind['key'], string[]> = { grn: ['receiver'], invoice: [], 'debit-note': ['reason'] }

/** Purchase invoice: the supplier's own bill number / date (what GSTR-2B lists). Reference only — editable after posting too. */
function supplierBill(b: Record<string, unknown>, prev?: Record<string, unknown>): [string, string | null] {
  const no = b.supplierInvNo !== undefined || b.supplier_inv_no !== undefined
    ? String(b.supplierInvNo ?? b.supplier_inv_no ?? '').trim().slice(0, 40) : String(prev?.supplier_inv_no ?? '')
  const raw = b.supplierInvDate !== undefined ? b.supplierInvDate : b.supplier_inv_date
  const date = raw !== undefined ? (raw ? assertDate('Supplier bill date', raw) : null) : ((prev?.supplier_inv_date as string | null | undefined) ?? null)
  return [no, date]
}

function docRoutes(path: string, kind: Kind) {
  router.get(path, async (req: Request, res: Response, next) => {
    try {
      const showDeleted = req.query.deleted === 'true'
      const { rows } = await pool.query(
        `SELECT * FROM ${kind.table} WHERE tenant_id = $1 AND ${showDeleted ? 'deleted_at IS NOT NULL' : 'deleted_at IS NULL'} ORDER BY date DESC, id DESC`,
        [req.user!.tenantId])
      res.json(rows.map(r => present(kind, r)))
    } catch (err) { next(err) }
  })

  // The cash and bank accounts a payment / refund can go through (Record payment)
  router.get(`${path}/payment-accounts`, async (req: Request, res: Response, next) => {
    try { res.json(await cashBankAccounts(pool, req.user!.tenantId)) } catch (err) { next(err) }
  })

  router.get(`${path}/:id`, async (req: Request, res: Response, next) => {
    try {
      const row = await fetchDoc(kind, req.user!.tenantId, Number(req.params.id))
      if (!row) { res.status(404).json({ error: 'Not found' }); return }
      res.json(row)
    } catch (err) { next(err) }
  })

  router.post(path, async (req: Request, res: Response, next) => {
    const tenantId = req.user!.tenantId
    const b = req.body as Record<string, unknown>
    const status = String(b.status ?? 'Draft')
    const client = await pool.connect()
    try {
      if (!Object.keys(kind.transitions).includes(status) || status === 'Cancelled') throw new RuleError(`A new ${kind.label} can't start as ${status}.`)
      await client.query('BEGIN')
      const v = await prepare(client, kind, tenantId, b, null)
      const docNo = await nextDocNo(client, kind.table, kind.noCol, tenantId, b.docNo ?? b[kind.noCol], kind.prefix)
      const extra = EXTRA[kind.key]
      const cols = [kind.noCol, 'date', 'vendor_id', 'branch_code', kind.linkCol, 'subtotal', 'total_tax', 'grand_total',
                    'notes', 'status', 'items', 'requester', 'department', 'tax_mode', 'gst_type',
                    ...(kind === PINV ? ['due_date', 'supplier_inv_no', 'supplier_inv_date'] : []), ...(kind === DN ? ['amount', 'return_stock'] : []), ...extra]
      const vals = [docNo, v.date, v.vendorId, v.branchCode, v.linkId, v.subtotal, v.totalTax, v.grandTotal,
                    b.notes ?? '', status, JSON.stringify(v.items), b.requester ?? '', b.department ?? '', v.taxMode, v.gstType,
                    ...(kind === PINV ? [v.dueDate, ...supplierBill(b)] : []), ...(kind === DN ? [v.grandTotal, v.returnStock] : []), ...extra.map(c => b[c] ?? '')]
      const { rows } = await client.query(
        `INSERT INTO ${kind.table} (tenant_id, ${cols.join(', ')}) VALUES ($1, ${cols.map((_, i) => `$${i + 2}`).join(', ')}) RETURNING id`,
        [tenantId, ...vals])
      const addedProducts = await applyEffects(client, kind, tenantId, docNo, null, status, v)
      await client.query('COMMIT')
      res.status(201).json({ ...await fetchDoc(kind, tenantId, rows[0].id), ...(addedProducts.length ? { addedProducts } : {}) })
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {})
      next(err)
    } finally { client.release() }
  })

  router.put(`${path}/:id`, async (req: Request, res: Response, next) => {
    const tenantId = req.user!.tenantId
    const id = Number(req.params.id)
    const b = req.body as Record<string, unknown>
    const client = await pool.connect()
    try {
      await client.query('BEGIN')
      const { rows: prevRows } = await client.query(
        `SELECT * FROM ${kind.table} WHERE id = $1 AND tenant_id = $2 AND deleted_at IS NULL FOR UPDATE`, [id, tenantId])
      const prev = prevRows[0]
      if (!prev) { await client.query('ROLLBACK'); res.status(404).json({ error: 'Not found' }); return }
      const prevStatus = String(prev.status)
      const newStatus = String(b.status ?? prevStatus)
      const docNo = String(prev[kind.noCol])
      assertTransition(kind.label, kind.transitions, prevStatus, newStatus)
      // A debit note already deducted from the vendor payment is used up
      if (kind === DN && prev.applied_voucher && newStatus !== prevStatus && (newStatus === 'Settled' || newStatus === 'Cancelled')) {
        const { rows: [inv] } = await client.query('SELECT pinv_no FROM purchase_invoices WHERE id = $1', [prev.pinv_id])
        throw new RuleError(newStatus === 'Settled'
          ? `${docNo} was deducted when ${inv?.pinv_no ?? 'the invoice'} was paid — it can't also be refunded by the vendor.`
          : `${docNo} was deducted when ${inv?.pinv_no ?? 'the invoice'} was paid. Move the invoice back to Posted first, then cancel the debit note.`)
      }

      // Once out of Draft the document has moved stock / is in the ledger — keep its content
      const locked = prevStatus !== 'Draft' || newStatus === 'Cancelled'
      const v: Content = locked
        ? { date: sqlDate(prev.date), vendorId: Number(prev.vendor_id), branchCode: prev.branch_code ?? '', linkId: prev[kind.linkCol] ?? null,
            dueDate: prev.due_date ? sqlDate(prev.due_date) : null, subtotal: Number(prev.subtotal), totalTax: Number(prev.total_tax),
            grandTotal: Number(prev.grand_total), taxMode: prev.tax_mode, gstType: prev.gst_type, items: prev.items ?? [],
            returnStock: kind !== DN || prev.return_stock !== false,
            // The content is locked, the payment is not: Record payment's account and date
            paidAccount: b.paidAccount, paidDate: b.paidDate }
        : await prepare(client, kind, tenantId, b, id)
      if (locked && kind === PINV && (b.dueDate ?? b.due_date)) {
        const due = assertDate('Due date', b.dueDate ?? b.due_date)
        if (due < v.date) throw new RuleError('Due date can\'t be before the invoice date.')
        v.dueDate = due
      }
      if (newStatus === 'Cancelled' && prevStatus !== 'Cancelled') {
        const child = await blockingChild(client, kind, tenantId, id)
        if (child) throw new RuleError(`${child} is raised against ${docNo}. Cancel it first.`)
      }

      const extra = EXTRA[kind.key]
      const sets = ['date', 'vendor_id', 'branch_code', kind.linkCol, 'subtotal', 'total_tax', 'grand_total', 'notes', 'status',
                    'items', 'requester', 'department', 'tax_mode', 'gst_type',
                    ...(kind === PINV ? ['due_date', 'supplier_inv_no', 'supplier_inv_date'] : []), ...(kind === DN ? ['amount', 'return_stock'] : []), ...extra]
      const vals = [v.date, v.vendorId, v.branchCode, v.linkId, v.subtotal, v.totalTax, v.grandTotal, b.notes ?? prev.notes ?? '', newStatus,
                    JSON.stringify(v.items), b.requester ?? prev.requester ?? '', b.department ?? prev.department ?? '', v.taxMode, v.gstType,
                    ...(kind === PINV ? [v.dueDate, ...supplierBill(b, prev)] : []), ...(kind === DN ? [v.grandTotal, v.returnStock] : []), ...extra.map(c => b[c] ?? prev[c] ?? '')]
      await client.query(
        `UPDATE ${kind.table} SET ${sets.map((c, i) => `${c} = $${i + 3}`).join(', ')} WHERE id = $1 AND tenant_id = $2`,
        [id, tenantId, ...vals])

      const addedProducts = newStatus !== prevStatus || kind.booked.includes(newStatus) ? await applyEffects(client, kind, tenantId, docNo, prevStatus, newStatus, v) : []
      await client.query('COMMIT')
      res.json({ ...await fetchDoc(kind, tenantId, id), ...(addedProducts.length ? { addedProducts } : {}) })
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {})
      next(err)
    } finally { client.release() }
  })

  router.delete(`${path}/:id`, async (req: Request, res: Response, next) => {
    try {
      const tenantId = req.user!.tenantId
      const { rows } = await pool.query(
        `SELECT status, ${kind.noCol} AS no FROM ${kind.table} WHERE id = $1 AND tenant_id = $2 AND deleted_at IS NULL`, [req.params.id, tenantId])
      if (!rows[0]) { res.status(404).json({ error: 'Not found' }); return }
      if (kind.booked.includes(rows[0].status)) {
        throw new RuleError(`${rows[0].no} is ${rows[0].status} and has updated stock / accounts. Cancel it instead of deleting.`)
      }
      const child = await blockingChild(pool, kind, tenantId, Number(req.params.id))
      if (child) throw new RuleError(`${child} is linked to ${rows[0].no}. Cancel it first.`)
      await pool.query(`UPDATE ${kind.table} SET deleted_at = NOW() WHERE id = $1 AND tenant_id = $2`, [req.params.id, tenantId])
      res.status(204).end()
    } catch (err) { next(err) }
  })

  router.patch(`${path}/:id/restore`, async (req: Request, res: Response, next) => {
    try {
      const { rowCount } = await pool.query(
        `UPDATE ${kind.table} SET deleted_at = NULL WHERE id = $1 AND tenant_id = $2 AND deleted_at IS NOT NULL`, [req.params.id, req.user!.tenantId])
      if (!rowCount) { res.status(404).json({ error: 'Not found' }); return }
      res.json(await fetchDoc(kind, req.user!.tenantId, Number(req.params.id)))
    } catch (err) { next(err) }
  })
}

docRoutes('/grns', GRN)
router.post('/invoices', limitInvoices())   // the plan's (or the organisation's) invoice limit
docRoutes('/invoices', PINV)
docRoutes('/debit-notes', DN)

export default router
