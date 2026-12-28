/**
 * Sales Flow routes
 *
 * Proposals, Packing Lists → generic CRUD (no side effects)
 * Delivery Vouchers        → custom: stock movement on "Delivered", returned on "Cancelled"
 * Sales Invoices           → custom: ledger + COGS when Posted/Paid/Overdue; reversal on "Cancelled"
 * Credit Notes             → custom: ledger when Issued/Settled (+ goods back to stock when "restock"); reversal on "Cancelled"
 * Proforma Invoices        → generic CRUD
 *
 * Status transitions for documents with side effects are enforced here
 * (see lib/sales-rules.ts). Booked documents can't be edited or deleted —
 * they must be cancelled, which reverses their stock / ledger effects.
 */
import { Router } from 'express'
import type { Request, Response } from 'express'
import type { PoolClient } from 'pg'
import pool from '../db.js'
import { crudRouter } from '../lib/crud.js'
import { authenticate } from '../middleware/auth.js'
import { toCamel, applyAliasToRow } from '../lib/transform.js'
import { salesDiscountGuard } from '../lib/discountPolicy.js'
import { assignDocNo } from '../lib/assignDocNo.js'
import {
  reverseStockOut, type StockLine,
  postInvoiceLedger, postInvoiceReceipt, reverseInvoiceReceipt,
  postCreditNoteLedger, postCreditNoteRefund, reverseCreditNoteRefund, cashBankAccounts, moneyAccount, paymentDate,
  postSalesReturn, reverseSalesReturn, stockedProducts,
  assertWithinCreditLimit,
} from '../lib/sales-effects.js'
import { limitInvoices } from '../middleware/planLimits.js'
import { keepInternalNotes } from '../lib/internalNotes.js'
import { refreshRecurring, makeDueInvoices } from '../lib/recurringInvoices.js'
import { wholeRupeeLines } from '../lib/wholeRupee.js'
import { syncSaleGroup, syncAfterLeaving, deliveryOf, lockSaleStock, unbookChallanCost, DC_SENT } from '../lib/saleStock.js'
import {
  RuleError, assertTransition, nextDocNo, reverseVoucher, isVoucherOpen,
  sqlDate, todayStr, assertDate, termsToDays, addDays, computeTotals,
  DV_TRANSITIONS, SINV_TRANSITIONS, CN_TRANSITIONS, SINV_BOOKED, CN_BOOKED,
} from '../lib/sales-rules.js'

/** Items stored as JSON text: a damaged value reads as no items instead of failing the request */
const jsonList = (s: string): unknown[] => { try { const v: unknown = JSON.parse(s); return Array.isArray(v) ? v : [] } catch { return [] } }

const router = Router()
router.use(authenticate)
// Internal notes (team only — never on the PDF / email): kept whichever route saves the document
for (const [path, table] of [['/proposals', 'proposals'], ['/proforma', 'proforma_invoices'], ['/packing-lists', 'packing_lists'],
  ['/delivery-vouchers', 'delivery_vouchers'], ['/invoices', 'sales_invoices'], ['/credit-notes', 'credit_notes']] as const) router.use(path, keepInternalNotes(table))

// ── Generic routes (no side effects) ─────────────────────────────────────────

const PROPOSAL_COL_MAP = { prop_no: 'proposalNo' }

/**
 * PATCH /proposals/:id/status — lightweight status-only update.
 * Avoids sending the full document through the generic crudRouter PUT,
 * which can bind-error when the client spreads runtime fields that map
 * to unexpected DB column names or carry undefined values.
 */
router.patch('/proposals/:id/status', async (req: Request, res: Response, next) => {
  try {
    const { status } = req.body as { status: string }
    const VALID = ['Draft', 'Sent', 'Accepted', 'Rejected', 'Cancelled']
    if (!VALID.includes(status)) {
      res.status(400).json({ error: `Invalid status. Must be one of: ${VALID.join(', ')}` })
      return
    }
    const { rows } = await pool.query(
      `UPDATE proposals SET status = $1
       WHERE id = $2 AND tenant_id = $3 AND deleted_at IS NULL
       RETURNING *`,
      [status, Number(req.params.id), req.user!.tenantId],
    )
    if (!rows[0]) { res.status(404).json({ error: 'Not found' }); return }
    res.json(applyAliasToRow(toCamel(rows[0]), PROPOSAL_COL_MAP))
  } catch (err) { next(err) }
})


/** Numbered on the server from the organisation's number series (lib/assignDocNo.ts) */
const uniqueDocNo = assignDocNo

// Discount policy (Business Control → Discounts) on every save of a priced sales document
router.post('/proposals', salesDiscountGuard('proposals'))
router.put('/proposals/:id', salesDiscountGuard('proposals'))
router.post('/proforma', salesDiscountGuard('proforma_invoices'))
router.put('/proforma/:id', salesDiscountGuard('proforma_invoices'))
router.post('/invoices', limitInvoices())   // the plan's (or the organisation's) invoice limit
router.post('/invoices', salesDiscountGuard('sales_invoices'))
router.put('/invoices/:id', salesDiscountGuard('sales_invoices'))

router.use('/proposals',        crudRouter({ table: 'proposals',         preCreate: uniqueDocNo('proposals', 'prop_no', 'proposalNo', 'SP-'), softDelete: true, orderBy: 'date DESC', searchColumns: ['prop_no', 'subject'], columnMap: { prop_no: 'proposalNo' } }))
router.use('/packing-lists',    crudRouter({ table: 'packing_lists',     preCreate: uniqueDocNo('packing_lists', 'pl_no', 'plNo', 'PL-'), softDelete: true, orderBy: 'date DESC', searchColumns: ['pl_no', 'so_ref'], columnMap: { pl_no: 'plNo', customer_id: 'customerId', proposal_id: 'proposalId', branch_code: 'branchCode', so_ref: 'soRef', from_location_id: 'fromLocationId', delivery_address: 'deliveryAddress', tracking_no: 'trackingNo', packing_notes: 'packingNotes', total_packed_qty: 'totalPackedQty', total_weight_kg: 'totalWeightKg' } }))
router.use('/proforma',         crudRouter({ table: 'proforma_invoices', preCreate: uniqueDocNo('proforma_invoices', 'pi_no', 'docNo', 'PI-'), softDelete: true, orderBy: 'date DESC', searchColumns: ['pi_no'], columnMap: { pi_no: 'docNo', customer_id: 'partyId', branch_code: 'branchCode', grand_total: 'amount', proposal_id: 'proposalId', total_discount: 'totalDiscount', total_tax: 'totalTax', tax_mode: 'taxMode', gst_type: 'gstType' } }))

// ── Delivery Vouchers (custom — triggers stock movement on "Delivered") ───────

const DV_COLS = `id, tenant_id, dv_no, date, pl_id, customer_id, branch_code,
                 delivery_address, notes, internal_notes, status, items, updated_by, deleted_at, created_at, party_snapshot, sinv_id,
                 (SELECT s.sinv_no FROM sales_invoices s WHERE s.id = delivery_vouchers.sinv_id AND s.tenant_id = delivery_vouchers.tenant_id
                     AND s.deleted_at IS NULL) AS sinv_no,
                 (SELECT COALESCE(array_agg(s.sinv_no ORDER BY s.date, s.id), '{}') FROM sales_invoices s
                   WHERE s.tenant_id = delivery_vouchers.tenant_id AND s.dv_id = delivery_vouchers.id
                     AND s.deleted_at IS NULL AND s.status <> 'Cancelled') AS billed_on`

/** A challan made against an invoice: the invoice must be this customer's, not cancelled and not a POS bill */
async function checkDcInvoice(client: PoolClient, tenantId: number, sinvId: unknown, customerId: unknown): Promise<number | null> {
  const id = Number(sinvId) || null
  if (!id) return null
  const { rows: [inv] } = await client.query(
    'SELECT sinv_no, status, customer_id, pos_order_id FROM sales_invoices WHERE id = $1 AND tenant_id = $2 AND deleted_at IS NULL', [id, tenantId])
  if (!inv) throw new RuleError('The invoice this delivery is made against no longer exists.')
  if (inv.pos_order_id) throw new RuleError(`${inv.sinv_no} is a POS bill — its goods were handed over at the counter.`)
  if (inv.status === 'Cancelled') throw new RuleError(`Invoice ${inv.sinv_no} is cancelled — a delivery can't be made against it.`)
  if (customerId && Number(inv.customer_id) !== Number(customerId)) throw new RuleError(`Invoice ${inv.sinv_no} belongs to a different customer.`)
  return id
}

async function fetchDv(tenantId: number, id: number) {
  const { rows } = await pool.query(
    `SELECT ${DV_COLS} FROM delivery_vouchers WHERE id = $1 AND tenant_id = $2`,
    [id, tenantId],
  )
  return rows[0] ? toCamel(rows[0]) : null
}

/** Line items as stock lines (product matched by id, else by name) */
const stockLines = (items: unknown): StockLine[] =>
  (Array.isArray(items) ? items as Record<string, unknown>[] : []).map(i => ({
    productId:   (i.productId ?? i.product_id ?? null) as number | null,
    productName: String(i.productName ?? i.product_name ?? ''),
    qty:         Number(i.qty ?? 0),
    unit:        String(i.unit ?? 'Nos'),
  }))

router.get('/delivery-vouchers', async (req: Request, res: Response, next) => {
  try {
    const showDeleted = req.query.deleted === 'true'
    const { rows } = await pool.query(
      `SELECT ${DV_COLS} FROM delivery_vouchers
       WHERE tenant_id = $1 AND ${showDeleted ? 'deleted_at IS NOT NULL' : 'deleted_at IS NULL'}
       ORDER BY date DESC, id DESC`,
      [req.user!.tenantId],
    )
    res.json(rows.map(toCamel))
  } catch (err) { next(err) }
})

router.get('/delivery-vouchers/:id', async (req: Request, res: Response, next) => {
  try {
    const row = await fetchDv(req.user!.tenantId, Number(req.params.id))
    if (!row) { res.status(404).json({ error: 'Not found' }); return }
    res.json(row)
  } catch (err) { next(err) }
})

router.post('/delivery-vouchers', async (req: Request, res: Response, next) => {
  const tenantId = req.user!.tenantId
  const b = req.body as Record<string, unknown>
  const status = String(b.status ?? 'Draft')
  const client = await pool.connect()
  try {
    if (!['Draft', 'In Transit', 'Delivered'].includes(status)) throw new RuleError(`A new delivery voucher can't start as ${status}.`)
    if (!(b.customerId ?? b.customer_id)) throw new RuleError('Customer is required.')
    const date = assertDate('Delivery date', b.date)
    if (!stockLines(b.items).some(i => i.productName.trim() && i.qty > 0)) throw new RuleError('Add at least one item with a quantity.')
    await client.query('BEGIN')
    const sinvId = await checkDcInvoice(client, tenantId, b.sinvId ?? b.sinv_id, b.customerId ?? b.customer_id)
    const dvNo = await nextDocNo(client, 'delivery_vouchers', 'dv_no', tenantId, b.dvNo ?? b.dv_no, 'DC-')
    const { rows } = await client.query(
      `INSERT INTO delivery_vouchers
         (tenant_id, dv_no, date, pl_id, customer_id, branch_code,
          delivery_address, notes, status, items, updated_by, sinv_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING id`,
      [tenantId, dvNo, date, b.plId ?? b.pl_id ?? null,
       b.customerId ?? b.customer_id, b.branchCode ?? b.branch_code ?? '',
       b.deliveryAddress ?? b.delivery_address ?? '',
       b.notes ?? '', status,
       JSON.stringify(b.items ?? []),
       b.updatedBy ?? b.updated_by ?? '', sinvId],
    )
    const dvId = rows[0].id as number

    // Sent (In Transit) or Delivered: its goods are out of the store — stock and their cost (DLV-<no>) go with them.
    // An invoice doesn't move stock.
    if (DC_SENT.includes(status)) {
      await syncSaleGroup(client, tenantId, { kind: 'dc', id: dvId }, { kind: 'dc', id: dvId }, (b.fromLocationId ?? b.from_location_id) as number | null)
    }
    await client.query('COMMIT')
    res.status(201).json(await fetchDv(tenantId, dvId))
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {})
    next(err)
  } finally { client.release() }
})

router.put('/delivery-vouchers/:id', async (req: Request, res: Response, next) => {
  const tenantId = req.user!.tenantId
  const dvId = Number(req.params.id)
  const b = req.body as Record<string, unknown>
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    const { rows: prevRows } = await client.query(
      `SELECT * FROM delivery_vouchers WHERE id = $1 AND tenant_id = $2 AND deleted_at IS NULL FOR UPDATE`,
      [dvId, tenantId],
    )
    const prev = prevRows[0]
    if (!prev) { await client.query('ROLLBACK'); res.status(404).json({ error: 'Not found' }); return }
    const prevStatus = prev.status as string
    const dvNo       = prev.dv_no as string
    const newStatus  = String(b.status ?? prevStatus)
    assertTransition('delivery voucher', DV_TRANSITIONS, prevStatus, newStatus)

    // Sent (in transit / delivered) and cancelled vouchers have moved stock — their content is frozen
    const locked = DC_SENT.includes(prevStatus) || prevStatus === 'Cancelled'
    if (!locked) {
      assertDate('Delivery date', b.date)
      if (newStatus !== 'Cancelled' && !stockLines(b.items).some(i => i.productName.trim() && i.qty > 0)) {
        throw new RuleError('Add at least one item with a quantity.')
      }
    }
    const v = locked
      ? { date: prev.date, plId: prev.pl_id, customerId: prev.customer_id, branchCode: prev.branch_code,
          address: prev.delivery_address, items: prev.items, sinvId: prev.sinv_id ?? null }
      : { date: b.date, plId: b.plId ?? b.pl_id ?? null, customerId: b.customerId ?? b.customer_id,
          branchCode: b.branchCode ?? b.branch_code ?? '', address: b.deliveryAddress ?? b.delivery_address ?? '',
          items: b.items ?? [],
          // The invoice it is made against: a new link is checked; the one it has stays (even if that invoice was cancelled since)
          sinvId: ('sinvId' in b || 'sinv_id' in b) && (Number(b.sinvId ?? b.sinv_id) || null) !== (Number(prev.sinv_id) || null)
            ? await checkDcInvoice(client, tenantId, b.sinvId ?? b.sinv_id, b.customerId ?? b.customer_id)
            : prev.sinv_id ?? null }

    await client.query(
      `UPDATE delivery_vouchers SET
         date=$3, pl_id=$4, customer_id=$5, branch_code=$6,
         delivery_address=$7, notes=$8, status=$9, items=$10, updated_by=$11, sinv_id=$12
       WHERE id=$1 AND tenant_id=$2`,
      [dvId, tenantId, v.date, v.plId, v.customerId, v.branchCode, v.address,
       b.notes ?? prev.notes ?? '', newStatus, JSON.stringify(v.items ?? []),
       b.updatedBy ?? b.updated_by ?? '', v.sinvId],
    )

    // Out of the store (In Transit or Delivered): stock and the cost of the goods (DLV-<no>) go with them; back to
    // Draft: they come back (lib/saleStock.ts). Cancelled after it went out: the goods were returned — stock and cost
    // come back. A draft that is cancelled never moved anything. An invoice doesn't move stock.
    if (newStatus === 'Cancelled') {
      if (DC_SENT.includes(prevStatus)) {
        await lockSaleStock(client, tenantId)
        await reverseStockOut(client, tenantId, dvNo)
        await unbookChallanCost(client, tenantId, { no: dvNo, date: sqlDate(v.date), branch: String(v.branchCode ?? '') })
        await syncAfterLeaving(client, tenantId, { kind: 'dc', id: dvId })
      }
    } else if (DC_SENT.includes(newStatus) || DC_SENT.includes(prevStatus)) {
      await syncSaleGroup(client, tenantId, { kind: 'dc', id: dvId }, { kind: 'dc', id: dvId }, (b.fromLocationId ?? b.from_location_id) as number | null)
    }

    await client.query('COMMIT')
    res.json(await fetchDv(tenantId, dvId))
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {})
    next(err)
  } finally { client.release() }
})

router.delete('/delivery-vouchers/:id', async (req: Request, res: Response, next) => {
  try {
    const tenantId = req.user!.tenantId
    const { rows } = await pool.query(
      `SELECT status, dv_no FROM delivery_vouchers WHERE id = $1 AND tenant_id = $2 AND deleted_at IS NULL`,
      [req.params.id, tenantId])
    if (!rows[0]) { res.status(404).json({ error: 'Not found' }); return }
    if (DC_SENT.includes(rows[0].status)) throw new RuleError(`${rows[0].dv_no} is ${rows[0].status === 'Delivered' ? 'delivered' : 'in transit'} — its goods are out of stock. Cancel it first to return them.`)
    const { rows: inv } = await pool.query(
      `SELECT sinv_no FROM sales_invoices WHERE tenant_id = $1 AND dv_id = $2 AND deleted_at IS NULL AND status <> 'Cancelled' LIMIT 1`,
      [tenantId, req.params.id])
    if (inv[0]) throw new RuleError(`Invoice ${inv[0].sinv_no} was raised from this delivery. Cancel or delete it first.`)
    await pool.query(`UPDATE delivery_vouchers SET deleted_at = NOW() WHERE id = $1 AND tenant_id = $2`, [req.params.id, tenantId])
    res.status(204).end()
  } catch (err) { next(err) }
})

router.patch('/delivery-vouchers/:id/restore', async (req: Request, res: Response, next) => {
  try {
    const { rowCount } = await pool.query(
      `UPDATE delivery_vouchers SET deleted_at = NULL WHERE id = $1 AND tenant_id = $2 AND deleted_at IS NOT NULL`,
      [req.params.id, req.user!.tenantId])
    if (!rowCount) { res.status(404).json({ error: 'Not found' }); return }
    res.json(await fetchDv(req.user!.tenantId, Number(req.params.id)))
  } catch (err) { next(err) }
})

/**
 * GET /delivery-vouchers/:id/invoice-seed
 * Returns enriched invoice line items by tracing:
 *   delivery_voucher → packing_list → proposal → proposals.items JSONB (with prices)
 * Falls back to DV items with zero prices if no proposal is linked.
 */
router.get('/delivery-vouchers/:id/invoice-seed', async (req: Request, res: Response, next) => {
  try {
    const tenantId = req.user!.tenantId
    const dvId     = Number(req.params.id)

    // 1. Fetch the DV
    const { rows: dvRows } = await pool.query(
      `SELECT dv_no, pl_id, customer_id, branch_code, delivery_address, items
       FROM delivery_vouchers WHERE id = $1 AND tenant_id = $2`,
      [dvId, tenantId],
    )
    if (!dvRows[0]) { res.status(404).json({ error: 'Not found' }); return }
    const dv = dvRows[0]
    const dvItems: Array<{ productName: string; qty: number; unit: string }> =
      (typeof dv.items === 'string' ? jsonList(dv.items) : dv.items) ?? []

    // 2. Try to find the linked proposal via packing list
    // Proposal items are stored as JSONB in proposals.items with camelCase keys
    // (ProposalTab saves { description, qty, unit, unitPrice, discountPct, taxPct, ... })
    let proposalItems: Array<{
      description: string; qty: number; unit: string
      unitPrice: number; discountPct: number; taxPct: number
      amount: number; discountAmount: number; taxAmount: number; total: number
    }> = []

    if (dv.pl_id) {
      const { rows: plRows } = await pool.query(
        `SELECT proposal_id, so_ref FROM packing_lists WHERE id = $1 AND tenant_id = $2`,
        [dv.pl_id, tenantId],
      )
      let proposalId = plRows[0]?.proposal_id as number | null

      // Fallback for older records: proposal_id may be NULL but so_ref holds the prop_no
      if (!proposalId && plRows[0]?.so_ref) {
        const { rows: byRef } = await pool.query(
          `SELECT id FROM proposals WHERE prop_no = $1 AND tenant_id = $2 LIMIT 1`,
          [plRows[0].so_ref, tenantId],
        )
        proposalId = byRef[0]?.id ?? null
      }

      if (proposalId) {
        // Read items from the JSONB column — stored in camelCase by the frontend
        const { rows: propRows } = await pool.query(
          `SELECT items FROM proposals WHERE id = $1 AND tenant_id = $2`,
          [proposalId, tenantId],
        )
        const rawItems: unknown = propRows[0]?.items
        const parsed: Record<string, unknown>[] =
          typeof rawItems === 'string' ? jsonList(rawItems) as Record<string, unknown>[] :
          Array.isArray(rawItems)      ? rawItems : []

        proposalItems = parsed.map(r => ({
          // SalesProposalItem uses `description` (not productName)
          description:    String(r.description ?? r.product_name ?? r.productName ?? ''),
          qty:            Number(r.qty ?? 1),
          unit:           String(r.unit ?? 'Nos'),
          unitPrice:      Number(r.unitPrice ?? r.unit_price ?? 0),
          discountPct:    Number(r.discountPct ?? r.discount_pct ?? 0),
          taxPct:         Number(r.taxPct ?? r.tax_pct ?? 0),
          amount:         Number(r.amount ?? 0),
          discountAmount: Number(r.discountAmount ?? r.discount_amount ?? 0),
          taxAmount:      Number(r.taxAmount ?? r.tax_amount ?? 0),
          total:          Number(r.total ?? 0),
        }))
      }
    }

    // 3. Fallback price source: product catalog (used when no proposal is linked)
    //    Fetch all matching products by name for this tenant in one query
    const dvProductNames = dvItems.map(di => String(di.productName ?? '').trim()).filter(Boolean)
    const catalogMap: Map<string, { sellingPrice: number; taxPct: number; unit: string }> = new Map()
    if (dvProductNames.length > 0) {
      const placeholders = dvProductNames.map((_, i) => `$${i + 2}`).join(', ')
      const { rows: prodRows } = await pool.query(
        `SELECT name, selling_price, tax_pct, unit
         FROM products
         WHERE tenant_id = $1
           AND LOWER(name) = ANY(ARRAY[${placeholders}]::text[])
           AND deleted_at IS NULL`,
        [tenantId, ...dvProductNames.map(n => n.toLowerCase())],
      )
      for (const r of prodRows) {
        catalogMap.set(String(r.name).toLowerCase(), {
          sellingPrice: Number(r.selling_price ?? 0),
          taxPct:       Number(r.tax_pct ?? 0),
          unit:         String(r.unit ?? 'Nos'),
        })
      }
    }

    // 4. Build result items: proposal prices first, then catalog prices, then zero
    const resultItems = dvItems.map((di, idx) => {
      const dvName = String(di.productName ?? '').trim().toLowerCase()
      const pi = proposalItems.find(
        p => p.description.trim().toLowerCase() === dvName,
      ) ?? proposalItems[idx]

      if (pi) {
        const qty           = Number(di.qty ?? pi.qty)
        const amount        = qty * pi.unitPrice
        const discountAmt   = (amount * pi.discountPct) / 100
        const taxable       = amount - discountAmt
        const taxAmt        = (taxable * pi.taxPct) / 100
        return {
          id:             idx + 1,
          productName:    di.productName,
          qty,
          unit:           di.unit || pi.unit,
          unitPrice:      pi.unitPrice,
          discountPct:    pi.discountPct,
          taxPct:         pi.taxPct,
          amount,
          discountAmount: discountAmt,
          taxAmount:      taxAmt,
          total:          taxable + taxAmt,
        }
      }

      // Fallback: look up from product catalog
      const cat = catalogMap.get(dvName)
      if (cat) {
        const qty         = Number(di.qty ?? 1)
        const amount      = qty * cat.sellingPrice
        const taxAmt      = (amount * cat.taxPct) / 100
        return {
          id:             idx + 1,
          productName:    di.productName,
          qty,
          unit:           di.unit || cat.unit,
          unitPrice:      cat.sellingPrice,
          discountPct:    0,
          taxPct:         cat.taxPct,
          amount,
          discountAmount: 0,
          taxAmount:      taxAmt,
          total:          amount + taxAmt,
        }
      }

      return {
        id:             idx + 1,
        productName:    di.productName,
        qty:            Number(di.qty ?? 1),
        unit:           di.unit ?? 'Nos',
        unitPrice:      0,
        discountPct:    0,
        taxPct:         18,
        amount:         0,
        discountAmount: 0,
        taxAmount:      0,
        total:          0,
      }
    })

    // Several invoices can bill one delivery: the form gets only what is not billed yet — less what invoices raised
    // from it (and the invoice it was made against) already bill, matched by product
    const { rows: billedRows } = await pool.query(
      `SELECT sinv_no, items FROM sales_invoices WHERE tenant_id = $1 AND deleted_at IS NULL AND status <> 'Cancelled'
          AND (dv_id = $2 OR id = (SELECT sinv_id FROM delivery_vouchers WHERE id = $2 AND tenant_id = $1))`, [tenantId, dvId])
    const billedQty = new Map<string, number>()
    for (const r of billedRows) for (const it of (typeof r.items === 'string' ? jsonList(r.items) : r.items ?? []) as Record<string, unknown>[]) {
      const k = String(it.productName ?? it.description ?? '').trim().toLowerCase()
      if (k) billedQty.set(k, (billedQty.get(k) ?? 0) + (Number(it.qty) || 0))
    }
    const toBill = resultItems.map(it => {
      const k = String(it.productName ?? '').trim().toLowerCase()
      const already = Math.min(Number(it.qty) || 0, billedQty.get(k) ?? 0)
      billedQty.set(k, (billedQty.get(k) ?? 0) - already)
      const qty = Math.round(((Number(it.qty) || 0) - already) * 1000) / 1000
      const amount = qty * it.unitPrice, discountAmount = amount * it.discountPct / 100, taxAmount = (amount - discountAmount) * it.taxPct / 100
      return { ...it, qty, amount, discountAmount, taxAmount, total: amount - discountAmount + taxAmount }
    }).filter(it => it.qty > 0).map((it, i) => ({ ...it, id: i + 1 }))
    if (!toBill.length) throw new RuleError(`${dv.dv_no} is fully billed (${billedRows.map(r => r.sinv_no).join(', ')}).`)
    res.json({
      partyId:      dv.customer_id,
      branchCode:   dv.branch_code,
      shipTo:       dv.delivery_address ?? '',
      gstType:      'cgst_sgst',
      taxMode:      'exclusive',
      items:        toBill,
      billedOn:     billedRows.map(r => r.sinv_no),
    })
  } catch (err) { next(err) }
})

// ── Sales Invoices (custom — ledger while Posted/Paid/Overdue, reversal on "Cancelled") ──

const SINV_COLS = `id, tenant_id, sinv_no AS doc_no, date, due_date, dv_id,
                   customer_id AS party_id, branch_code,
                   subtotal, total_discount, total_tax, grand_total AS amount, notes, internal_notes,
                   status, items, bill_to, ship_to, updated_by, tax_mode, gst_type,
                   recurring_frequency, recurring_end_date, recurring_mode, recurring_next_date, recurring_paused,
                   recurring_parent_id, recurring_last_error, pos_order_id, deleted_at, created_at, party_snapshot,
                   (SELECT d.dv_no FROM delivery_vouchers d WHERE d.id = sales_invoices.dv_id AND d.tenant_id = sales_invoices.tenant_id) AS dv_no`

async function fetchSinv(tenantId: number, id: number) {
  const { rows } = await pool.query(
    `SELECT ${SINV_COLS} FROM sales_invoices WHERE id = $1 AND tenant_id = $2`,
    [id, tenantId],
  )
  return rows[0] ? (await withDelivery(tenantId, rows))[0] : null
}

type SinvContent = {
  date: string; dueDate: string; dvId: number | null; customerId: unknown; branchCode: string
  subtotal: number; totalDiscount: number; totalTax: number; grandTotal: number
  billTo: unknown; shipTo: unknown; taxMode: string; gstType: unknown; items: unknown[]
}

/**
 * Validate an editable invoice and derive its money fields from the line items.
 * POS invoices keep the totals the till charged (the customer has already paid them).
 */
async function prepareInvoice(client: PoolClient, tenantId: number, b: Record<string, unknown>, invoiceId: number | null): Promise<SinvContent> {
  const date = assertDate('Invoice date', b.date)
  const customerId = b.customerId ?? b.partyId ?? b.customer_id ?? null
  const isPos = !!(b.posOrderId ?? b.pos_order_id)
  if (!isPos && !customerId) throw new RuleError('Customer is required.')

  // GST switched off in Settings → every invoice is tax-exempt; whole-rupee prices → unit prices rounded
  const { rows: cfg } = await client.query('SELECT * FROM system_config WHERE tenant_id = $1', [tenantId])
  const gstOn = cfg[0]?.gst_enabled !== false
  const taxMode = gstOn ? (b.taxMode ?? b.tax_mode ?? 'exclusive') : 'exempt'

  let money: Pick<SinvContent, 'subtotal' | 'totalDiscount' | 'totalTax' | 'grandTotal' | 'items' | 'taxMode'>
  if (isPos) {
    const items = Array.isArray(b.items) ? b.items : []
    money = {
      items, taxMode: String(taxMode),
      subtotal: Number(b.subtotal ?? 0), totalDiscount: Number(b.totalDiscount ?? b.total_discount ?? 0),
      totalTax: Number(b.totalTax ?? b.total_tax ?? 0), grandTotal: Number(b.grandTotal ?? b.amount ?? b.grand_total ?? 0),
    }
    if (!(money.grandTotal >= 0) || !(money.totalTax >= 0)) throw new RuleError('Invoice totals are invalid.')
  } else {
    money = computeTotals(cfg[0]?.whole_rupee_prices ? wholeRupeeLines(b.items) : b.items, taxMode)
  }
  if (money.items.length === 0) throw new RuleError('Add at least one line item.')

  // Due date: as entered, else from the customer's payment terms ("30 days" → +30)
  let dueDate = b.dueDate ?? b.due_date
  if (dueDate) {
    dueDate = assertDate('Due date', dueDate)
    if ((dueDate as string) < date) throw new RuleError('Due date can\'t be before the invoice date.')
  } else {
    const { rows } = customerId
      ? await client.query('SELECT payment_terms FROM customers WHERE id = $1 AND tenant_id = $2', [customerId, tenantId])
      : { rows: [] as { payment_terms: string }[] }
    dueDate = addDays(date, termsToDays(rows[0]?.payment_terms))
  }

  // Raised from a delivery: a new link must be to a live delivery of this customer. Several invoices may bill one
  // delivery (part billing) — stock stays right through lib/saleStock.ts. The link an invoice already has stays as it
  // was (its delivery may have been cancelled since).
  const dvId = (Number(b.dvId ?? b.dv_id) || null)
  const { rows: [had] } = invoiceId ? await client.query('SELECT dv_id FROM sales_invoices WHERE id = $1 AND tenant_id = $2', [invoiceId, tenantId]) : { rows: [] }
  if (dvId && dvId !== (Number(had?.dv_id) || null)) {
    const { rows } = await client.query('SELECT dv_no, status, customer_id FROM delivery_vouchers WHERE id = $1 AND tenant_id = $2 AND deleted_at IS NULL', [dvId, tenantId])
    if (!rows[0]) throw new RuleError('The linked delivery voucher no longer exists.')
    if (rows[0].status === 'Cancelled') throw new RuleError(`Delivery ${rows[0].dv_no} is cancelled — it can't be invoiced.`)
    if (customerId && Number(rows[0].customer_id) !== Number(customerId)) throw new RuleError(`Delivery ${rows[0].dv_no} belongs to a different customer.`)
  }

  return {
    date, dueDate: dueDate as string, dvId, customerId, branchCode: String(b.branchCode ?? b.branch_code ?? ''),
    ...money,
    billTo: b.billTo ?? b.bill_to ?? '', shipTo: b.shipTo ?? b.ship_to ?? '', gstType: b.gstType ?? b.gst_type ?? '',
  }
}

/**
 * Apply ledger / stock / receipt effects for an invoice moving prevStatus → newStatus.
 * An invoice bills — its goods leave stock with its delivery challans, their cost with them (lib/saleStock.ts).
 * A POS bill is the counter: its goods leave stock here and its voucher carries their cost.
 */
async function applyInvoiceEffects(
  client: PoolClient, tenantId: number, sinvNo: string, prevStatus: string | null, newStatus: string,
  v: { date: unknown; branchCode: unknown; grandTotal: unknown; totalTax: unknown; items: unknown; dvId: unknown; gstType?: unknown; paidWith?: { method: string; amount: number }[]
       /** Record payment: the cash / bank account it came into and the date */
       paidAccount?: unknown; paidDate?: unknown },
) {
  const date = sqlDate(v.date)
  const branch = String(v.branchCode ?? '')
  const voucherNo = `SINV-${sinvNo}`
  const lines = stockLines(v.items)

  if (SINV_BOOKED.includes(newStatus)) {
    const me = await invoiceOf(client, tenantId, sinvNo)
    // Book when entering a booked status — also heals invoices that skipped posting before. The cost of goods only on
    // a POS bill: other invoices' goods are costed by their delivery challans when they leave
    const { rowCount } = await client.query(
      'SELECT 1 FROM ledger_entries WHERE tenant_id = $1 AND voucher_no = $2 LIMIT 1', [tenantId, voucherNo])
    if (!rowCount) await postInvoiceLedger(client, tenantId, sinvNo, date, branch, Number(v.grandTotal ?? 0), Number(v.totalTax ?? 0), me?.pos ? lines : [], v.gstType)
    // Stock: a POS bill hands its goods over at the counter; an invoice moves none
    if (me?.pos) await syncSaleGroup(client, tenantId, { kind: 'inv', id: me.id }, { kind: 'inv', id: me.id })

    // Received on the date given (Record payment); else: Paid when created → the invoice's date, marked Paid later → today.
    // Into the account chosen (cash / bank); a POS bill splits by how it was paid.
    if (newStatus === 'Paid') {
      const into = v.paidWith ? undefined : await moneyAccount(client, tenantId, v.paidAccount)
      await postInvoiceReceipt(client, tenantId, sinvNo, paymentDate(v.paidDate, prevStatus === null ? date : todayStr(), date), branch, Number(v.grandTotal ?? 0), v.paidWith, into)
    }
    else if (prevStatus === 'Paid') await reverseInvoiceReceipt(client, tenantId, sinvNo, todayStr(), branch)
  } else if (newStatus === 'Cancelled') {
    if (await isVoucherOpen(client, tenantId, voucherNo)) await reverseVoucher(client, tenantId, voucherNo, todayStr(), branch)
    // What it took out itself (a POS bill, or an invoice booked before 1.7.0) comes back; its sale is re-balanced
    await lockSaleStock(client, tenantId)
    await reverseStockOut(client, tenantId, sinvNo)
    const me = await invoiceOf(client, tenantId, sinvNo)
    if (me) await syncAfterLeaving(client, tenantId, { kind: 'inv', id: me.id })
  }
}

async function invoiceOf(client: PoolClient, tenantId: number, sinvNo: string): Promise<{ id: number; pos: boolean } | null> {
  const { rows } = await client.query('SELECT id, pos_order_id FROM sales_invoices WHERE tenant_id = $1 AND sinv_no = $2 ORDER BY deleted_at NULLS FIRST, id DESC LIMIT 1', [tenantId, sinvNo])
  return rows[0] ? { id: Number(rows[0].id), pos: !!rows[0].pos_order_id } : null
}

/** The invoices as the app shows them — with what has been delivered against each (invoices of goods) */
async function withDelivery<T extends Record<string, unknown>>(tenantId: number, rows: T[]) {
  if (!rows.length) return rows.map(toCamel)
  const d = await deliveryOf(pool, tenantId, rows.map(r => ({ id: Number(r.id), date: r.date, created_at: r.created_at, dv_id: r.dv_id, status: String(r.status), items: r.items, pos_order_id: r.pos_order_id, deleted_at: r.deleted_at })))
  return rows.map(r => ({ ...toCamel(r), delivery: d.get(Number(r.id)) ?? null }))
}

router.get('/invoices', async (req: Request, res: Response, next) => {
  try {
    const showDeleted = req.query.deleted === 'true'
    const { rows } = await pool.query(
      `SELECT ${SINV_COLS} FROM sales_invoices
       WHERE tenant_id = $1 AND ${showDeleted ? 'deleted_at IS NOT NULL' : 'deleted_at IS NULL'}
       ORDER BY date DESC, id DESC`,
      [req.user!.tenantId],
    )
    res.json(await withDelivery(req.user!.tenantId, rows))
  } catch (err) { next(err) }
})

/**
 * GET /invoices/:id/delivery-seed — a delivery challan for an invoice: what is not delivered yet (several challans
 * can deliver one invoice), the customer and the delivery address
 */
router.get('/invoices/:id(\\d+)/delivery-seed', async (req: Request, res: Response, next) => {
  try {
    const tenantId = req.user!.tenantId
    const { rows: [inv] } = await pool.query(
      `SELECT id, sinv_no, date, created_at, customer_id, branch_code, ship_to, bill_to, status, items, dv_id, pos_order_id, deleted_at
         FROM sales_invoices WHERE id = $1 AND tenant_id = $2 AND deleted_at IS NULL`, [Number(req.params.id), tenantId])
    if (!inv) { res.status(404).json({ error: 'Not found' }); return }
    if (inv.status === 'Cancelled') throw new RuleError(`${inv.sinv_no} is cancelled — nothing to deliver.`)
    if (inv.pos_order_id) throw new RuleError(`${inv.sinv_no} is a POS bill — its goods were handed over at the counter.`)
    const d = (await deliveryOf(pool, tenantId, [inv])).get(Number(inv.id))
    if (!d) throw new RuleError(`${inv.sinv_no} has no goods to deliver (services only).`)
    const left = new Map(d.lines.map(l => [l.productId, Math.round((l.billed - l.delivered) * 1000) / 1000]))
    const byName = new Map(d.lines.map(l => [l.name.trim().toLowerCase(), l.productId]))
    const items: { id: number; productId: number; productName: string; qty: number; unit: string; remarks: string }[] = []
    for (const it of (typeof inv.items === 'string' ? jsonList(inv.items) : inv.items ?? []) as Record<string, unknown>[]) {
      const pid = Number(it.productId) || byName.get(String(it.productName ?? '').trim().toLowerCase())
      if (!pid || !left.has(pid)) continue
      const qty = Math.min(Number(it.qty) || 0, left.get(pid)!)
      if (qty <= 0) continue
      left.set(pid, Math.round((left.get(pid)! - qty) * 1000) / 1000)
      items.push({ id: items.length + 1, productId: pid, productName: String(it.productName ?? ''), qty, unit: String(it.unit ?? 'Nos'), remarks: '' })
    }
    if (!items.length) throw new RuleError(`${inv.sinv_no} is fully delivered (${d.challans.join(', ')}).`)
    res.json({ customerId: inv.customer_id, branchCode: inv.branch_code, deliveryAddress: inv.ship_to || inv.bill_to || '',
      sinvId: inv.id, sinvNo: inv.sinv_no, items, deliveredOn: d.challans })
  } catch (err) { next(err) }
})

// ── Recurring invoices (lib/recurringInvoices.ts) ──────────────────────────────
const recurringMode = (v: unknown) => v === 'email' ? 'email' : 'draft'

/** Every recurring schedule: customer, cycle, next date, end, how many made, the last one and any problem */
/** GET /invoices/payment-accounts, /credit-notes/payment-accounts — the cash and bank accounts money can go through */
const paymentAccounts = async (req: Request, res: Response, next: (e?: unknown) => void) => {
  try { res.json(await cashBankAccounts(pool, req.user!.tenantId)) } catch (err) { next(err) }
}
router.get('/invoices/payment-accounts', paymentAccounts)
router.get('/credit-notes/payment-accounts', paymentAccounts)

router.get('/invoices/recurring', async (req: Request, res: Response, next) => {
  try {
    const t = req.user!.tenantId
    const { rows } = await pool.query(
      `SELECT s.id, s.sinv_no, s.date, s.grand_total, s.status, s.recurring_frequency, s.recurring_end_date, s.recurring_mode,
              s.recurring_next_date, s.recurring_paused, s.recurring_count, s.recurring_last_error, c.name AS customer_name, c.email AS customer_email,
              last.sinv_no AS last_no, last.date AS last_date, last.status AS last_status
         FROM sales_invoices s
         LEFT JOIN customers c ON c.id = s.customer_id
         LEFT JOIN LATERAL (SELECT sinv_no, date, status FROM sales_invoices m WHERE m.recurring_parent_id = s.id AND m.deleted_at IS NULL ORDER BY m.date DESC LIMIT 1) last ON TRUE
        WHERE s.tenant_id = $1 AND s.deleted_at IS NULL AND s.recurring_parent_id IS NULL
          AND s.recurring_frequency IN ('weekly','monthly','quarterly','yearly')
        ORDER BY (s.recurring_next_date IS NULL), s.recurring_next_date, s.id`, [t])
    res.json(rows.map(r => toCamel(r)))
  } catch (err) { next(err) }
})

/** Pause / resume / stop a schedule (stop: no more invoices; the ones made stay); draft / email: what the next ones do */
router.put('/invoices/recurring/:id/:action(pause|resume|stop|draft|email)', async (req: Request, res: Response, next) => {
  try {
    const t = req.user!.tenantId, id = Number(req.params.id), action = req.params.action
    if (action === 'draft' || action === 'email') {
      const { rowCount } = await pool.query(`UPDATE sales_invoices SET recurring_mode = $3 WHERE tenant_id = $1 AND id = $2 AND recurring_parent_id IS NULL AND recurring_frequency <> 'none'`, [t, id, action])
      if (!rowCount) { res.status(404).json({ error: 'Recurring invoice not found' }); return }
      res.json({ ok: true }); return
    }
    const sql = action === 'stop'
      ? `UPDATE sales_invoices SET recurring_frequency = 'none', recurring_next_date = NULL, recurring_paused = FALSE WHERE tenant_id = $1 AND id = $2 AND recurring_parent_id IS NULL`
      : `UPDATE sales_invoices SET recurring_paused = $3 WHERE tenant_id = $1 AND id = $2 AND recurring_parent_id IS NULL AND recurring_frequency <> 'none'`
    const { rowCount } = await pool.query(sql, action === 'stop' ? [t, id] : [t, id, action === 'pause'])
    if (!rowCount) { res.status(404).json({ error: 'Recurring invoice not found' }); return }
    res.json({ ok: true })
  } catch (err) { next(err) }
})

/** Make the due invoices now (all schedules, or one) instead of waiting for the hourly run */
router.post('/invoices/recurring/run', async (req: Request, res: Response, next) => {
  try {
    const only = Number((req.body as { id?: unknown })?.id) || undefined
    res.json({ made: await makeDueInvoices(req.user!.tenantId, only) })
  } catch (err) { next(err) }
})

router.get('/invoices/:id', async (req: Request, res: Response, next) => {
  try {
    const row = await fetchSinv(req.user!.tenantId, Number(req.params.id))
    if (!row) { res.status(404).json({ error: 'Not found' }); return }
    res.json(row)
  } catch (err) { next(err) }
})

/**
 * Create a sales invoice inside the caller's transaction and apply its stock / ledger / receipt effects.
 * Used by POST /invoices and by POS checkout (routes/pos.ts), so a POS sale is booked atomically.
 */
export async function insertSalesInvoice(client: PoolClient, tenantId: number, b: Record<string, unknown>) {
  const status = String(b.status ?? 'Draft')
  if (!['Draft', ...SINV_BOOKED].includes(status)) throw new RuleError(`A new invoice can't start as ${status}.`)
  const row = await prepareInvoice(client, tenantId, b, null)
  if (status === 'Posted' || status === 'Overdue') {
    await assertWithinCreditLimit(client, tenantId, row.customerId, row.grandTotal, null)
  }
  const sinvNo = await nextDocNo(client, 'sales_invoices', 'sinv_no', tenantId, b.sinvNo ?? b.docNo ?? b.sinv_no, 'SINV-')
  const { rows } = await client.query(
    `INSERT INTO sales_invoices
       (tenant_id, sinv_no, date, due_date, dv_id, customer_id, branch_code,
        subtotal, total_discount, total_tax, grand_total, notes, status,
        items, bill_to, ship_to, updated_by, tax_mode, gst_type,
        recurring_frequency, recurring_end_date, pos_order_id)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22)
     RETURNING id`,
    [tenantId, sinvNo,
     row.date, row.dueDate, row.dvId, row.customerId, row.branchCode,
     row.subtotal, row.totalDiscount, row.totalTax, row.grandTotal,
     b.notes ?? '', status,
     JSON.stringify(row.items),
     row.billTo, row.shipTo,
     b.updatedBy ?? b.updated_by ?? '',
     row.taxMode, row.gstType,
     // Column is NOT NULL DEFAULT 'none' — POS and API callers omit it
     b.recurringFrequency ?? b.recurring_frequency ?? 'none',
     b.recurringEndDate ?? b.recurring_end_date ?? null,
     b.posOrderId ?? b.pos_order_id ?? null,
    ],
  )
  const sinvId = rows[0].id as number
  const paidWith = Array.isArray(b.paidWith) ? (b.paidWith as { method: string; amount: number }[]) : undefined
  await applyInvoiceEffects(client, tenantId, sinvNo, null, status, { ...row, paidWith, paidAccount: b.paidAccount, paidDate: b.paidDate })
  if ((b.recurringFrequency ?? b.recurring_frequency ?? 'none') !== 'none') {
    await client.query('UPDATE sales_invoices SET recurring_mode = $2 WHERE id = $1', [sinvId, recurringMode(b.recurringMode)])
    await refreshRecurring(client, tenantId, sinvId)
  }
  return { id: sinvId, sinvNo }
}

/** Cancel the invoice of a voided POS order: stock back, sale + receipt reversed */
export async function cancelPosInvoice(client: PoolClient, tenantId: number, posOrderId: number) {
  const { rows } = await client.query(
    `SELECT * FROM sales_invoices WHERE tenant_id = $1 AND pos_order_id = $2 AND deleted_at IS NULL AND status <> 'Cancelled' FOR UPDATE`,
    [tenantId, posOrderId])
  await cancelInvoiceRows(client, tenantId, rows)
}

/** Cancel one invoice by id (e-commerce order cancelled): stock back, sale + receipt reversed. False when already cancelled. */
export async function cancelSalesInvoice(client: PoolClient, tenantId: number, sinvId: number): Promise<boolean> {
  const { rows } = await client.query(
    `SELECT * FROM sales_invoices WHERE tenant_id = $1 AND id = $2 AND deleted_at IS NULL AND status <> 'Cancelled' FOR UPDATE`, [tenantId, sinvId])
  await cancelInvoiceRows(client, tenantId, rows)
  return rows.length > 0
}

async function cancelInvoiceRows(client: PoolClient, tenantId: number, rows: { id: number; sinv_no: string; status: string; date: unknown; branch_code: unknown; grand_total: unknown; total_tax: unknown; items: unknown; dv_id: unknown; gst_type: unknown }[]) {
  for (const inv of rows) {
    if (inv.status === 'Paid') await applyInvoiceEffects(client, tenantId, inv.sinv_no, 'Paid', 'Posted', { ...inv, branchCode: inv.branch_code, grandTotal: inv.grand_total, totalTax: inv.total_tax, dvId: inv.dv_id, gstType: inv.gst_type })
    await client.query(`UPDATE sales_invoices SET status = 'Cancelled' WHERE id = $1`, [inv.id])
    await applyInvoiceEffects(client, tenantId, inv.sinv_no, 'Posted', 'Cancelled',
      { date: inv.date, branchCode: inv.branch_code, grandTotal: inv.grand_total, totalTax: inv.total_tax, items: inv.items, dvId: inv.dv_id, gstType: inv.gst_type })
  }
}

router.post('/invoices', async (req: Request, res: Response, next) => {
  const tenantId = req.user!.tenantId
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    const { id } = await insertSalesInvoice(client, tenantId, req.body as Record<string, unknown>)
    await client.query('COMMIT')
    res.status(201).json(await fetchSinv(tenantId, id))
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {})
    next(err)
  } finally { client.release() }
})

router.put('/invoices/:id', async (req: Request, res: Response, next) => {
  const tenantId = req.user!.tenantId
  const sinvId = Number(req.params.id)
  const b = req.body as Record<string, unknown>
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    const { rows: prevRows } = await client.query(
      `SELECT * FROM sales_invoices WHERE id = $1 AND tenant_id = $2 AND deleted_at IS NULL FOR UPDATE`,
      [sinvId, tenantId],
    )
    const prev = prevRows[0]
    if (!prev) { await client.query('ROLLBACK'); res.status(404).json({ error: 'Not found' }); return }
    const prevStatus = prev.status as string
    const sinvNo     = prev.sinv_no as string
    const newStatus  = String(b.status ?? prevStatus)
    assertTransition('invoice', SINV_TRANSITIONS, prevStatus, newStatus)

    // Once out of Draft the invoice is in the ledger — keep its financial content
    const locked = prevStatus !== 'Draft'
    const v = locked || newStatus === 'Cancelled'
      ? { date: sqlDate(prev.date), dueDate: sqlDate(prev.due_date), dvId: prev.dv_id, customerId: prev.customer_id,
          branchCode: prev.branch_code, subtotal: Number(prev.subtotal), totalDiscount: Number(prev.total_discount),
          totalTax: Number(prev.total_tax), grandTotal: Number(prev.grand_total), billTo: prev.bill_to, shipTo: prev.ship_to,
          taxMode: prev.tax_mode, gstType: prev.gst_type, items: prev.items }
      : await prepareInvoice(client, tenantId, { ...b, posOrderId: prev.pos_order_id }, sinvId)
    // A booked invoice may still get a later due date (e.g. extended credit)
    if (locked && (b.dueDate ?? b.due_date)) {
      const due = assertDate('Due date', b.dueDate ?? b.due_date)
      if (due < v.date) throw new RuleError('Due date can\'t be before the invoice date.')
      v.dueDate = due
    }

    if (newStatus !== prevStatus && (newStatus === 'Posted' || newStatus === 'Overdue') && prevStatus === 'Draft') {
      await assertWithinCreditLimit(client, tenantId, v.customerId, v.grandTotal, sinvId)
    }
    if (newStatus === 'Cancelled' && prevStatus !== 'Cancelled') {
      const { rows: cn } = await client.query(
        `SELECT cn_no FROM credit_notes WHERE tenant_id = $1 AND sinv_id = $2 AND deleted_at IS NULL AND status <> 'Cancelled' LIMIT 1`,
        [tenantId, sinvId])
      if (cn[0]) throw new RuleError(`Credit note ${cn[0].cn_no} is issued against this invoice. Cancel the credit note first.`)
    }

    await client.query(
      `UPDATE sales_invoices SET
         date=$3, due_date=$4, dv_id=$5, customer_id=$6, branch_code=$7,
         subtotal=$8, total_discount=$9, total_tax=$10, grand_total=$11, notes=$12,
         status=$13, items=$14, bill_to=$15, ship_to=$16, updated_by=$17,
         tax_mode=$18, gst_type=$19, recurring_frequency=$20, recurring_end_date=$21
       WHERE id=$1 AND tenant_id=$2`,
      [sinvId, tenantId,
       v.date, v.dueDate, v.dvId, v.customerId, v.branchCode,
       v.subtotal, v.totalDiscount, v.totalTax, v.grandTotal,
       b.notes ?? prev.notes ?? '', newStatus,
       JSON.stringify(v.items ?? []), v.billTo, v.shipTo,
       b.updatedBy ?? b.updated_by ?? '',
       v.taxMode, v.gstType,
       b.recurringFrequency ?? b.recurring_frequency ?? prev.recurring_frequency ?? 'none',
       b.recurringEndDate ?? b.recurring_end_date ?? prev.recurring_end_date ?? null,
      ],
    )
    if (b.recurringMode !== undefined) await client.query('UPDATE sales_invoices SET recurring_mode = $2 WHERE id = $1', [sinvId, recurringMode(b.recurringMode)])
    await refreshRecurring(client, tenantId, sinvId)

    if (newStatus !== prevStatus || SINV_BOOKED.includes(newStatus)) {
      await applyInvoiceEffects(client, tenantId, sinvNo, prevStatus, newStatus, { ...v, paidAccount: b.paidAccount, paidDate: b.paidDate })
    }

    await client.query('COMMIT')
    res.json(await fetchSinv(tenantId, sinvId))
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {})
    next(err)
  } finally { client.release() }
})

router.delete('/invoices/:id', async (req: Request, res: Response, next) => {
  try {
    const tenantId = req.user!.tenantId
    const { rows } = await pool.query(
      `SELECT status, sinv_no FROM sales_invoices WHERE id = $1 AND tenant_id = $2 AND deleted_at IS NULL`,
      [req.params.id, tenantId])
    if (!rows[0]) { res.status(404).json({ error: 'Not found' }); return }
    if (SINV_BOOKED.includes(rows[0].status)) {
      throw new RuleError(`${rows[0].sinv_no} is ${rows[0].status} and in the ledger. Cancel it instead of deleting.`)
    }
    const { rows: cn } = await pool.query(
      `SELECT cn_no FROM credit_notes WHERE tenant_id = $1 AND sinv_id = $2 AND deleted_at IS NULL AND status <> 'Cancelled' LIMIT 1`,
      [tenantId, req.params.id])
    if (cn[0]) throw new RuleError(`Credit note ${cn[0].cn_no} is linked to this invoice. Cancel it first.`)
    await pool.query(`UPDATE sales_invoices SET deleted_at = NOW() WHERE id = $1 AND tenant_id = $2`, [req.params.id, tenantId])
    res.status(204).end()
  } catch (err) { next(err) }
})

router.patch('/invoices/:id/restore', async (req: Request, res: Response, next) => {
  try {
    const { rowCount } = await pool.query(
      `UPDATE sales_invoices SET deleted_at = NULL WHERE id = $1 AND tenant_id = $2 AND deleted_at IS NOT NULL`,
      [req.params.id, req.user!.tenantId])
    if (!rowCount) { res.status(404).json({ error: 'Not found' }); return }
    res.json(await fetchSinv(req.user!.tenantId, Number(req.params.id)))
  } catch (err) { next(err) }
})

// ── Credit Notes (custom — ledger while Issued/Settled, reversal on "Cancelled") ──

const CN_COLS = `id, tenant_id, cn_no AS doc_no, date, sinv_id, customer_id, branch_code,
                 reason, amount, subtotal, notes, internal_notes, status, items,
                 total_discount, total_tax, gst_type, restock, updated_by, deleted_at, created_at, party_snapshot`

async function fetchCn(tenantId: number, id: number) {
  const { rows } = await pool.query(
    `SELECT ${CN_COLS} FROM credit_notes WHERE id = $1 AND tenant_id = $2`,
    [id, tenantId],
  )
  return rows[0] ? toCamel(rows[0]) : null
}

/**
 * Ledger / stock effects for a credit note moving prevStatus → newStatus:
 * Issued/Settled → credit booked, and returned goods back in stock when it restocks;
 * Settled → refund paid out; Cancelled → all of it reversed.
 */
async function applyCnEffects(
  client: PoolClient, tenantId: number, cnNo: string, prevStatus: string | null, newStatus: string,
  row: { date: unknown; branchCode: unknown; amount: unknown; totalTax: unknown; gstType?: unknown; restock?: unknown; items?: unknown; sinvId?: unknown
         /** Record payment: the cash / bank account the refund was paid from and the date */
         paidAccount?: unknown; paidDate?: unknown },
) {
  const grandTotal = Number(row.amount ?? 0)
  const totalTax   = Math.min(Number(row.totalTax ?? 0), grandTotal)
  const branch     = String(row.branchCode ?? '')
  const voucherNo  = `CN-${cnNo}`
  if (CN_BOOKED.includes(newStatus)) {
    const { rowCount } = await client.query(
      'SELECT 1 FROM ledger_entries WHERE tenant_id = $1 AND voucher_no = $2 LIMIT 1', [tenantId, voucherNo])
    if (!rowCount && grandTotal > 0) await postCreditNoteLedger(client, tenantId, cnNo, sqlDate(row.date), branch, grandTotal, totalTax, row.gstType)
    if (row.restock === true) await postSalesReturn(client, tenantId, cnNo, sqlDate(row.date), branch, stockLines(row.items), await saleRefs(client, tenantId, row.sinvId))
    if (newStatus === 'Settled') await postCreditNoteRefund(client, tenantId, cnNo, paymentDate(row.paidDate, todayStr(), sqlDate(row.date)), branch, grandTotal, await moneyAccount(client, tenantId, row.paidAccount))
    else if (prevStatus === 'Settled') await reverseCreditNoteRefund(client, tenantId, cnNo, todayStr(), branch)
  } else if (newStatus === 'Cancelled') {
    await reverseCreditNoteRefund(client, tenantId, cnNo, todayStr(), branch)
    if (await isVoucherOpen(client, tenantId, voucherNo)) await reverseVoucher(client, tenantId, voucherNo, todayStr(), branch)
    await reverseSalesReturn(client, tenantId, cnNo, todayStr(), branch)
  }
}

/** Documents whose stock movements took the invoice's goods out: the invoice itself, or its delivery */
async function saleRefs(client: PoolClient, tenantId: number, sinvId: unknown): Promise<string[]> {
  if (!sinvId) return []
  const { rows } = await client.query(
    `SELECT i.sinv_no AS no FROM sales_invoices i WHERE i.id = $1 AND i.tenant_id = $2
     UNION ALL
     SELECT d.dv_no FROM delivery_vouchers d JOIN sales_invoices i ON i.id = $1 AND i.tenant_id = d.tenant_id
      WHERE d.tenant_id = $2 AND (d.id = i.dv_id OR d.sinv_id = i.id)`, [sinvId, tenantId])
  return rows.map(r => r.no as string).filter(Boolean)
}

/**
 * Goods returned on credit notes can't exceed what the invoice sold, product by product
 * (other restocking credit notes on the same invoice count too). Without an invoice, every
 * returned line must at least be a stocked product.
 */
async function assertReturnWithinInvoice(client: PoolClient, tenantId: number, sinvId: unknown, items: unknown, excludeCnId: number | null) {
  const returning = await stockedProducts(client, tenantId, stockLines(items))
  if (!returning.length) throw new RuleError('Nothing to put back in stock — none of the lines is a stocked product. Untick "Return goods to stock" for a price-only credit note.')
  if (!sinvId) return
  const { rows: [inv] } = await client.query(
    'SELECT id, sinv_no, date, created_at, dv_id, status, items, pos_order_id, deleted_at FROM sales_invoices WHERE id = $1 AND tenant_id = $2', [sinvId, tenantId])
  if (!inv) return
  const sold = new Map((await stockedProducts(client, tenantId, stockLines(inv.items))).map(s => [s.product.id, s.qty]))
  // Only goods that left can come back: an invoice's leave with its delivery challans (a POS bill's at the counter)
  const dl = inv.pos_order_id ? null : (await deliveryOf(client, tenantId, [inv])).get(Number(inv.id))
  const out = dl ? new Map(dl.lines.map(l => [l.productId, l.delivered])) : sold
  const { rows: others } = await client.query(
    `SELECT items FROM credit_notes WHERE tenant_id = $1 AND sinv_id = $2 AND deleted_at IS NULL AND status <> 'Cancelled' AND restock
        AND ($3::int IS NULL OR id <> $3)`, [tenantId, sinvId, excludeCnId])
  const returned = new Map<number, number>()
  for (const o of others) for (const r of await stockedProducts(client, tenantId, stockLines(o.items))) returned.set(r.product.id, (returned.get(r.product.id) ?? 0) + r.qty)
  for (const { product, qty } of returning) {
    const soldQty = sold.get(product.id) ?? 0
    if (!soldQty) throw new RuleError(`${product.name} is not on invoice ${inv.sinv_no} — it can't be returned against it.`)
    const outQty = out.get(product.id) ?? 0
    const left = Math.round((outQty - (returned.get(product.id) ?? 0)) * 1000) / 1000
    if (qty > left + 1e-9) throw new RuleError(outQty < soldQty
      ? `${product.name}: ${qty} returned, but only ${Math.max(0, left)} can come back — ${outQty} of the ${soldQty} sold on ${inv.sinv_no} have been delivered${returned.get(product.id) ? `, ${returned.get(product.id)} returned already` : ''}. Goods not delivered are still in stock: untick "Return goods to stock" for them.`
      : `${product.name}: ${qty} returned, but only ${Math.max(0, left)} of the ${soldQty} sold on ${inv.sinv_no} can still be returned.`)
  }
}

/** A credit note must belong to a booked invoice of the same customer and can't exceed what's left on it */
async function assertCnWithinInvoice(client: PoolClient, tenantId: number, sinvId: unknown, amount: number, excludeCnId: number | null, customerId?: unknown) {
  if (!sinvId) return
  const { rows } = await client.query(
    `SELECT i.sinv_no, i.grand_total, i.status, i.customer_id,
            COALESCE((SELECT SUM(c.amount) FROM credit_notes c
                       WHERE c.tenant_id = i.tenant_id AND c.sinv_id = i.id AND c.deleted_at IS NULL
                         AND c.status <> 'Cancelled' AND ($3::int IS NULL OR c.id <> $3)), 0) AS credited
       FROM sales_invoices i WHERE i.id = $1 AND i.tenant_id = $2`,
    [sinvId, tenantId, excludeCnId])
  const inv = rows[0]
  if (!inv) throw new RuleError('The linked invoice no longer exists.')
  if (inv.status === 'Cancelled') throw new RuleError(`Invoice ${inv.sinv_no} is cancelled — no credit note needed.`)
  if (!SINV_BOOKED.includes(inv.status)) throw new RuleError(`Invoice ${inv.sinv_no} is still a draft — edit the invoice instead of raising a credit note.`)
  if (customerId && inv.customer_id && Number(inv.customer_id) !== Number(customerId)) {
    throw new RuleError(`Invoice ${inv.sinv_no} belongs to a different customer.`)
  }
  const remaining = Number(inv.grand_total) - Number(inv.credited)
  if (amount > remaining + 0.01) {
    throw new RuleError(`Credit note exceeds what's left on ${inv.sinv_no}: ₹${remaining.toFixed(2)} available.`)
  }
}

router.get('/credit-notes', async (req: Request, res: Response, next) => {
  try {
    const showDeleted = req.query.deleted === 'true'
    const { rows } = await pool.query(
      `SELECT ${CN_COLS} FROM credit_notes
       WHERE tenant_id = $1 AND ${showDeleted ? 'deleted_at IS NOT NULL' : 'deleted_at IS NULL'}
       ORDER BY date DESC, id DESC`,
      [req.user!.tenantId],
    )
    res.json(rows.map(toCamel))
  } catch (err) { next(err) }
})

router.get('/credit-notes/:id', async (req: Request, res: Response, next) => {
  try {
    const row = await fetchCn(req.user!.tenantId, Number(req.params.id))
    if (!row) { res.status(404).json({ error: 'Not found' }); return }
    res.json(row)
  } catch (err) { next(err) }
})

/**
 * Create a credit note inside the caller's transaction and apply its ledger / refund effects.
 * Used by POST /credit-notes and by e-commerce refunds (lib/ecom/sync.ts).
 */
export async function insertCreditNote(client: PoolClient, tenantId: number, b: Record<string, unknown>) {
  const status = String(b.status ?? 'Draft')
  const amount = Number(b.amount ?? b.grandTotal ?? b.grand_total ?? 0)
  if (!['Draft', ...CN_BOOKED].includes(status)) throw new RuleError(`A new credit note can't start as ${status}.`)
  if (!(b.customerId ?? b.partyId ?? b.customer_id)) throw new RuleError('Customer is required.')
  if (!(amount > 0)) throw new RuleError('Credit note amount must be more than zero.')
  const date = assertDate('Credit note date', b.date)
  const totalTax = Number(b.totalTax ?? b.total_tax ?? 0)
  if (!(totalTax >= 0 && totalTax <= amount)) throw new RuleError('Credit note tax must be between zero and the credit amount.')
  const sinvId = b.sinvId ?? b.sinv_id ?? null
  const restock = b.restock === true
    await assertCnWithinInvoice(client, tenantId, sinvId, amount, null, b.customerId ?? b.partyId ?? b.customer_id)
    if (restock) await assertReturnWithinInvoice(client, tenantId, sinvId, b.items, null)
    const cnNo = await nextDocNo(client, 'credit_notes', 'cn_no', tenantId, b.cnNo ?? b.docNo ?? b.cn_no, 'CN-')
    const row = { date, branchCode: b.branchCode ?? b.branch_code ?? '', amount, totalTax, gstType: b.gstType ?? b.gst_type ?? '', restock, items: b.items ?? [], sinvId }
    const { rows } = await client.query(
      `INSERT INTO credit_notes
         (tenant_id, cn_no, date, sinv_id, customer_id, branch_code,
          reason, amount, notes, status, items, total_discount, total_tax, gst_type, updated_by, restock)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16) RETURNING id`,
      [tenantId, cnNo, row.date, sinvId,
       b.customerId ?? b.partyId ?? b.customer_id,
       row.branchCode, b.reason ?? '', amount,
       b.notes ?? '', status,
       JSON.stringify(b.items ?? []),
       b.totalDiscount ?? b.total_discount ?? 0,
       row.totalTax,
       b.gstType ?? b.gst_type ?? '',
       b.updatedBy ?? b.updated_by ?? '',
       restock,
      ],
    )
    const cnId = rows[0].id as number
    await applyCnEffects(client, tenantId, cnNo, null, status, { ...row, paidAccount: b.paidAccount, paidDate: b.paidDate })
  return { id: cnId, cnNo }
}

router.post('/credit-notes', async (req: Request, res: Response, next) => {
  const tenantId = req.user!.tenantId
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    const { id: cnId } = await insertCreditNote(client, tenantId, req.body as Record<string, unknown>)
    await client.query('COMMIT')
    res.status(201).json(await fetchCn(tenantId, cnId))
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {})
    next(err)
  } finally { client.release() }
})

router.put('/credit-notes/:id', async (req: Request, res: Response, next) => {
  const tenantId = req.user!.tenantId
  const cnId = Number(req.params.id)
  const b = req.body as Record<string, unknown>
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    const { rows: prevRows } = await client.query(
      `SELECT * FROM credit_notes WHERE id = $1 AND tenant_id = $2 AND deleted_at IS NULL FOR UPDATE`,
      [cnId, tenantId],
    )
    const prev = prevRows[0]
    if (!prev) { await client.query('ROLLBACK'); res.status(404).json({ error: 'Not found' }); return }
    const prevStatus = prev.status as string
    const cnNo       = prev.cn_no as string
    const newStatus  = String(b.status ?? prevStatus)
    assertTransition('credit note', CN_TRANSITIONS, prevStatus, newStatus)
    // Already deducted from the customer's payment of the invoice: the credit is used up
    if (prev.applied_voucher && newStatus !== prevStatus && (newStatus === 'Settled' || newStatus === 'Cancelled')) {
      const { rows: [inv] } = await client.query('SELECT sinv_no FROM sales_invoices WHERE id = $1', [prev.sinv_id])
      throw new RuleError(newStatus === 'Settled'
        ? `${cnNo} was deducted when ${inv?.sinv_no ?? 'the invoice'} was paid — the credit is already used, so it can't also be refunded.`
        : `${cnNo} was deducted when ${inv?.sinv_no ?? 'the invoice'} was paid. Move the invoice back to Posted first, then cancel the credit note.`)
    }

    const locked = prevStatus !== 'Draft'
    const v = locked
      ? { date: prev.date, sinvId: prev.sinv_id, customerId: prev.customer_id, branchCode: prev.branch_code,
          reason: prev.reason, amount: Number(prev.amount), items: prev.items, totalDiscount: prev.total_discount,
          totalTax: prev.total_tax, gstType: prev.gst_type, restock: prev.restock === true }
      : { date: b.date, sinvId: b.sinvId ?? b.sinv_id ?? null, customerId: b.customerId ?? b.partyId ?? b.customer_id,
          branchCode: b.branchCode ?? b.branch_code ?? '', reason: b.reason ?? '',
          amount: Number(b.amount ?? b.grandTotal ?? b.grand_total ?? 0), items: b.items ?? [],
          totalDiscount: b.totalDiscount ?? b.total_discount ?? 0, totalTax: b.totalTax ?? b.total_tax ?? 0,
          gstType: b.gstType ?? b.gst_type ?? '', restock: b.restock === undefined ? prev.restock === true : b.restock === true }
    if (newStatus !== 'Cancelled') {
      if (!(v.amount > 0)) throw new RuleError('Credit note amount must be more than zero.')
      if (!locked) {
        v.date = assertDate('Credit note date', v.date)
        if (!(Number(v.totalTax) >= 0 && Number(v.totalTax) <= v.amount)) throw new RuleError('Credit note tax must be between zero and the credit amount.')
        await assertCnWithinInvoice(client, tenantId, v.sinvId, v.amount, cnId, v.customerId)
        if (v.restock) await assertReturnWithinInvoice(client, tenantId, v.sinvId, v.items, cnId)
      }
    }

    await client.query(
      `UPDATE credit_notes SET
         date=$3, sinv_id=$4, customer_id=$5, branch_code=$6,
         reason=$7, amount=$8, notes=$9, status=$10, items=$11,
         total_discount=$12, total_tax=$13, gst_type=$14, updated_by=$15, restock=$16
       WHERE id=$1 AND tenant_id=$2`,
      [cnId, tenantId, v.date, v.sinvId, v.customerId, v.branchCode,
       v.reason, v.amount, b.notes ?? prev.notes ?? '', newStatus,
       JSON.stringify(v.items ?? []), v.totalDiscount, v.totalTax, v.gstType,
       b.updatedBy ?? b.updated_by ?? '', v.restock,
      ],
    )

    if (newStatus !== prevStatus || CN_BOOKED.includes(newStatus)) {
      await applyCnEffects(client, tenantId, cnNo, prevStatus, newStatus, { ...v, paidAccount: b.paidAccount, paidDate: b.paidDate })
    }

    await client.query('COMMIT')
    res.json(await fetchCn(tenantId, cnId))
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {})
    next(err)
  } finally { client.release() }
})

router.delete('/credit-notes/:id', async (req: Request, res: Response, next) => {
  try {
    const tenantId = req.user!.tenantId
    const { rows } = await pool.query(
      `SELECT status, cn_no FROM credit_notes WHERE id = $1 AND tenant_id = $2 AND deleted_at IS NULL`,
      [req.params.id, tenantId])
    if (!rows[0]) { res.status(404).json({ error: 'Not found' }); return }
    if (CN_BOOKED.includes(rows[0].status)) {
      throw new RuleError(`${rows[0].cn_no} is ${rows[0].status} and in the ledger. Cancel it instead of deleting.`)
    }
    await pool.query(`UPDATE credit_notes SET deleted_at = NOW() WHERE id = $1 AND tenant_id = $2`, [req.params.id, tenantId])
    res.status(204).end()
  } catch (err) { next(err) }
})

router.patch('/credit-notes/:id/restore', async (req: Request, res: Response, next) => {
  try {
    const { rowCount } = await pool.query(
      `UPDATE credit_notes SET deleted_at = NULL WHERE id = $1 AND tenant_id = $2 AND deleted_at IS NOT NULL`,
      [req.params.id, req.user!.tenantId])
    if (!rowCount) { res.status(404).json({ error: 'Not found' }); return }
    res.json(await fetchCn(req.user!.tenantId, Number(req.params.id)))
  } catch (err) { next(err) }
})

export default router
