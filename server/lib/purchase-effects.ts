/**
 * purchase-effects.ts
 * Side effects of purchase document status changes — the mirror of sales-effects.ts.
 *
 * Stock (goods only — Service products never move stock)
 *   GRN → Received / Partial              : stock in  (one 'Purchase Receipt' movement per product)
 *   Invoice not raised against a GRN → booked : stock in  (direct purchase)
 *   Debit Note → Issued / Settled         : stock out ('Purchase Return')
 *   … → Cancelled                         : stock movement removed again
 *
 * Ledger (accounts resolved from the tenant's own chart of accounts)
 *   Invoice → Posted/Overdue/Paid : DR Inventory (stocked goods) + DR Purchases (services / other)
 *                                   DR Input GST                CR Accounts Payable
 *   Invoice → Paid                : DR Accounts Payable         CR Cash/Bank   (vendor payment)
 *   Debit Note → Issued/Settled   : DR Accounts Payable         CR Inventory / Purchases + CR Input GST
 *   Debit Note → Settled          : DR Cash/Bank                CR Accounts Payable (refund received)
 *   … → Cancelled / un-paid       : mirror-image reversal of the voucher
 */
import type { PoolClient } from 'pg'
import {
  accountFor, findAccount, postVoucher, stockedProducts, openPaymentVoucher, round2,
  type Line, type StockLine,
} from './sales-effects.js'
import { reverseVoucher } from './sales-rules.js'

type PurchaseLine = StockLine & { total?: number; taxAmount?: number; unitPrice?: number }

/** Line items from a stored / submitted document */
export function purchaseLines(items: unknown): PurchaseLine[] {
  return (Array.isArray(items) ? items as Record<string, unknown>[] : []).map(i => ({
    productId:   (i.productId ?? i.product_id ?? null) as number | null,
    productName: String(i.productName ?? i.product_name ?? ''),
    qty:         Number(i.qty) || 0,
    unit:        String(i.unit ?? 'Nos'),
    unitPrice:   Number(i.unitPrice ?? i.unit_price ?? 0),
    total:       Number(i.total ?? 0),
    taxAmount:   Number(i.taxAmount ?? i.tax_amount ?? 0),
  }))
}

/**
 * New products arriving on a purchase (GRN received, direct purchase invoice booked): a line whose product is not in
 * Products yet — no product id and no product of that name — is added to Products, so its stock comes in and the
 * cost goes to Inventory. Code P001 … in the product series; purchase price, unit, GST % and HSN from the line;
 * an SAC code (99…) makes it a Service. Returns the names added.
 */
export async function addNewPurchaseProducts(client: PoolClient, tenantId: number, items: unknown): Promise<string[]> {
  const list = Array.isArray(items) ? items as Record<string, unknown>[] : []
  const added: string[] = []
  const seen = new Set<string>()
  for (const i of list) {
    const name = String(i.productName ?? i.product_name ?? '').trim()
    if (!name || !(Number(i.qty) > 0) || seen.has(name.toLowerCase())) continue
    seen.add(name.toLowerCase())
    const id = Number(i.productId ?? i.product_id) || 0
    if (id) {
      const { rowCount } = await client.query('SELECT 1 FROM products WHERE tenant_id = $1 AND id = $2', [tenantId, id])
      if (rowCount) continue
    }
    const { rowCount: named } = await client.query(
      'SELECT 1 FROM products WHERE tenant_id = $1 AND LOWER(name) = LOWER($2) AND deleted_at IS NULL LIMIT 1', [tenantId, name])
    if (named) continue
    // One code at a time per organisation (two purchases saved together never take the same code)
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`products:${tenantId}`])
    const { rows: [n] } = await client.query<{ n: number }>(
      `SELECT COALESCE(MAX(SUBSTRING(code FROM 2)::int), 0)::int AS n FROM products WHERE tenant_id = $1 AND code ~ '^P[0-9]{1,9}$'`, [tenantId])
    const code = `P${String(n.n + 1).padStart(3, '0')}`
    const hsn = String(i.hsn ?? i.hsnCode ?? '').trim().slice(0, 20)
    const service = /^99/.test(hsn)
    await client.query(
      `INSERT INTO products (tenant_id, code, name, type, unit, purchase_price, selling_price, tax_pct, hsn, stock_qty, status, description)
       VALUES ($1,$2,$3,$4,$5,$6,0,$7,$8,0,'Active',$9)`,
      [tenantId, code, name.slice(0, 120), service ? 'Service' : 'Goods', String(i.unit ?? 'Nos').slice(0, 20) || 'Nos',
       Math.max(0, Number(i.unitPrice ?? i.unit_price ?? 0) || 0), Math.min(100, Math.max(0, Number(i.taxPct ?? i.tax_pct ?? 0) || 0)), hsn,
       'Added automatically from a purchase — set the selling price and category.'])
    added.push(`${name} (${code})`)
  }
  return added
}

/** Net (pre-tax) value of the stocked lines, and the net cost per unit of each stocked product */
async function stockedValue(client: PoolClient, tenantId: number, lines: PurchaseLine[]) {
  const stocked = await stockedProducts(client, tenantId, lines)
  const ids = new Set(stocked.map(s => s.product.id))
  const byName = new Map(stocked.map(s => [s.product.name.toLowerCase(), s.product.id]))
  let net = 0
  const cost = new Map<number, { value: number; qty: number }>()
  for (const l of lines) {
    const pid = l.productId && ids.has(Number(l.productId)) ? Number(l.productId) : byName.get(l.productName.trim().toLowerCase())
    if (!pid) continue
    const lineNet = Number(l.total ?? 0) - Number(l.taxAmount ?? 0)
    net += lineNet
    const c = cost.get(pid) ?? { value: 0, qty: 0 }
    c.value += lineNet; c.qty += Math.abs(Number(l.qty) || 0)
    cost.set(pid, c)
  }
  return { stocked, net: round2(net), unitCost: (pid: number) => { const c = cost.get(pid); return c && c.qty ? c.value / c.qty : 0 } }
}

// ── Stock ─────────────────────────────────────────────────────────────────────

/**
 * Stock in for a GRN or a direct purchase invoice. Idempotent per document.
 * Also records the latest net purchase cost on the product (used for COGS on sales).
 */
export async function postStockIn(
  client: PoolClient, tenantId: number, refNo: string, date: string, branchCode: string, lines: PurchaseLine[],
) {
  const { rowCount: done } = await client.query(
    `SELECT 1 FROM stock_movements WHERE tenant_id = $1 AND reference_no = $2 AND type = 'Purchase Receipt' LIMIT 1`,
    [tenantId, refNo])
  if (done) return
  const { stocked, unitCost } = await stockedValue(client, tenantId, lines)
  for (const { product, qty, unit } of stocked) {
    const cost = round2(unitCost(product.id)) || product.purchasePrice
    await client.query(
      `INSERT INTO stock_movements
         (tenant_id, mov_no, date, type, product_id, product_code, product_name,
          unit, qty, unit_cost, total_cost, reference_no, branch_code)
       VALUES ($1,$2,$3,'Purchase Receipt',$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
      [tenantId, `SM-${refNo}-${product.id}`.slice(0, 40), date, product.id, product.code, product.name,
       unit, qty, cost, round2(cost * qty), refNo, branchCode ?? ''])
    await client.query(
      `UPDATE products SET stock_qty = stock_qty + $1, purchase_price = CASE WHEN $2 > 0 THEN $2 ELSE purchase_price END
        WHERE id = $3 AND tenant_id = $4`,
      [qty, cost, product.id, tenantId])
  }
}

/** Goods returned to the vendor on a debit note. Idempotent per document. */
export async function postPurchaseReturn(
  client: PoolClient, tenantId: number, refNo: string, date: string, branchCode: string, lines: PurchaseLine[],
) {
  const { rowCount: done } = await client.query(
    `SELECT 1 FROM stock_movements WHERE tenant_id = $1 AND reference_no = $2 AND type = 'Purchase Return' LIMIT 1`,
    [tenantId, refNo])
  if (done) return
  const { stocked, unitCost } = await stockedValue(client, tenantId, lines)
  for (const { product, qty, unit } of stocked) {
    const cost = round2(unitCost(product.id)) || product.purchasePrice
    await client.query(
      `INSERT INTO stock_movements
         (tenant_id, mov_no, date, type, product_id, product_code, product_name,
          unit, qty, unit_cost, total_cost, reference_no, branch_code)
       VALUES ($1,$2,$3,'Purchase Return',$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
      [tenantId, `SM-${refNo}-${product.id}`.slice(0, 40), date, product.id, product.code, product.name,
       unit, qty, cost, round2(cost * qty), refNo, branchCode ?? ''])
    await client.query('UPDATE products SET stock_qty = stock_qty - $1 WHERE id = $2 AND tenant_id = $3', [qty, product.id, tenantId])
  }
}

/** Undo a document's stock movement ('Purchase Receipt' or 'Purchase Return') on cancellation. */
export async function reversePurchaseStock(client: PoolClient, tenantId: number, refNo: string, type: 'Purchase Receipt' | 'Purchase Return') {
  const { rows } = await client.query(
    `DELETE FROM stock_movements WHERE tenant_id = $1 AND reference_no = $2 AND type = $3 RETURNING product_id, qty`,
    [tenantId, refNo, type])
  const sign = type === 'Purchase Receipt' ? -1 : 1
  for (const row of rows) {
    if (!row.product_id) continue
    await client.query('UPDATE products SET stock_qty = stock_qty + $1 WHERE id = $2 AND tenant_id = $3',
      [sign * Number(row.qty), row.product_id, tenantId])
  }
}

// ── Ledger ────────────────────────────────────────────────────────────────────

/** Input GST: IGST to Input IGST, else half CGST / half SGST; falls back to one input-tax account. */
async function inputGstLines(
  client: PoolClient, tenantId: number, totalTax: number, gstType: unknown, side: 'debit' | 'credit', narration: string,
): Promise<Line[]> {
  if (totalTax <= 0.001) return []
  const line = (coaCode: string, amount: number, label: string): Line =>
    ({ coaCode, debit: side === 'debit' ? amount : 0, credit: side === 'credit' ? amount : 0, narration: `${label} ${narration}` })
  if (gstType === 'igst') {
    const igst = await findAccount(client, tenantId, 'Asset', '%input%igst%')
    if (igst) return [line(igst, totalTax, 'Input IGST')]
  } else {
    const [cgst, sgst] = [
      await findAccount(client, tenantId, 'Asset', '%input%cgst%'),
      await findAccount(client, tenantId, 'Asset', '%input%sgst%'),
    ]
    if (cgst && sgst) {
      const half = round2(totalTax / 2)
      return [line(cgst, half, 'Input CGST'), line(sgst, round2(totalTax - half), 'Input SGST')]
    }
  }
  return [line(await accountFor(client, tenantId, 'inputTax'), totalTax, 'Input GST')]
}

/** Inventory for stocked goods, Purchases for everything else (services, unlisted items) */
async function costLines(
  client: PoolClient, tenantId: number, netTotal: number, lines: PurchaseLine[], side: 'debit' | 'credit', narration: string,
): Promise<Line[]> {
  const { net: stockNet } = await stockedValue(client, tenantId, lines)
  const stock = Math.min(round2(stockNet), round2(netTotal))
  const other = round2(netTotal - stock)
  const out: Line[] = []
  const add = (coaCode: string, amount: number, label: string) =>
    out.push({ coaCode, debit: side === 'debit' ? amount : 0, credit: side === 'credit' ? amount : 0, narration: `${label} ${narration}` })
  if (stock > 0.001) add(await accountFor(client, tenantId, 'inventory'), stock, 'Inventory')
  if (Math.abs(other) > 0.001) add(await accountFor(client, tenantId, 'purchases'), other, 'Purchases')
  return out
}

/** Book a purchase invoice: DR Inventory/Purchases + Input GST, CR Accounts Payable */
export async function postPurchaseInvoiceLedger(
  client: PoolClient, tenantId: number, pinvNo: string, date: string, branchCode: string,
  grandTotal: number, totalTax: number, lines: PurchaseLine[], gstType?: unknown,
) {
  await postVoucher(client, tenantId, `PINV-${pinvNo}`, date, branchCode, [
    ...await costLines(client, tenantId, grandTotal - totalTax, lines, 'debit', pinvNo),
    ...await inputGstLines(client, tenantId, totalTax, gstType, 'debit', pinvNo),
    { coaCode: await accountFor(client, tenantId, 'payable'), debit: 0, credit: grandTotal, narration: `Purchase Invoice ${pinvNo}` },
  ])
}

/**
 * Vendor paid what is left on the invoice: DR Accounts Payable, CR Cash/Bank. Vouchers PAY-<doc>, PAY-<doc>-2, …
 * Left = invoice total − debit notes still open (Issued) against it; those notes are marked as used
 * by this payment (applied_voucher), so the vendor can't also be asked to refund them.
 */
export async function postVendorPayment(
  client: PoolClient, tenantId: number, pinvNo: string, date: string, branchCode: string, grandTotal: number,
  /** The cash / bank account it was paid from (Record payment); none = cash */
  from?: string,
) {
  const { open, next } = await openPaymentVoucher(client, tenantId, `PAY-${pinvNo}`)
  if (open) return
  const { rows: notes } = await client.query<{ id: number; dn_no: string; grand_total: string }>(
    `SELECT d.id, d.dn_no, d.grand_total FROM debit_notes d JOIN purchase_invoices p ON p.id = d.pinv_id AND p.tenant_id = d.tenant_id
      WHERE d.tenant_id = $1 AND p.pinv_no = $2 AND d.deleted_at IS NULL AND d.status = 'Issued' AND d.applied_voucher IS NULL
      ORDER BY d.id FOR UPDATE OF d`, [tenantId, pinvNo])
  const credit = round2(notes.reduce((s, n) => s + Number(n.grand_total), 0))
  const amount = round2(Math.max(0, grandTotal - credit))
  if (notes.length) await client.query('UPDATE debit_notes SET applied_voucher = $2 WHERE id = ANY($1)', [notes.map(n => n.id), next])
  if (amount <= 0) return
  const narration = `Payment to vendor — ${pinvNo}${credit > 0 ? ` (less ${notes.map(n => n.dn_no).join(', ')} ₹${credit})` : ''}`
  await postVoucher(client, tenantId, next, date, branchCode, [
    { coaCode: await accountFor(client, tenantId, 'payable'), debit: amount, credit: 0, narration },
    { coaCode: from || await accountFor(client, tenantId, 'cash'), debit: 0, credit: amount, narration },
  ])
}

/** Undo the invoice's open payment (moved back from Paid); its debit notes are free again. */
export async function reverseVendorPayment(client: PoolClient, tenantId: number, pinvNo: string, date: string, branchCode: string) {
  const { open } = await openPaymentVoucher(client, tenantId, `PAY-${pinvNo}`)
  if (open) await reverseVoucher(client, tenantId, open, date, branchCode)
  await client.query(
    `UPDATE debit_notes SET applied_voucher = NULL
      WHERE tenant_id = $1 AND (applied_voucher = 'PAY-' || $2 OR applied_voucher LIKE 'PAY-' || $2 || '-%')`,
    [tenantId, pinvNo])
}

/** Debit note issued: DR Accounts Payable, CR Inventory/Purchases + CR Input GST */
export async function postDebitNoteLedger(
  client: PoolClient, tenantId: number, dnNo: string, date: string, branchCode: string,
  grandTotal: number, totalTax: number, lines: PurchaseLine[], gstType?: unknown,
) {
  await postVoucher(client, tenantId, `DN-${dnNo}`, date, branchCode, [
    { coaCode: await accountFor(client, tenantId, 'payable'), debit: grandTotal, credit: 0, narration: `Debit Note ${dnNo}` },
    ...await costLines(client, tenantId, grandTotal - totalTax, lines, 'credit', `return — Debit Note ${dnNo}`),
    ...await inputGstLines(client, tenantId, totalTax, gstType, 'credit', `reversal — Debit Note ${dnNo}`),
  ])
}

/** Vendor refunded the debit note: DR Cash/Bank, CR Accounts Payable */
export async function postDebitNoteRefund(
  client: PoolClient, tenantId: number, dnNo: string, date: string, branchCode: string, amount: number, into?: string,
) {
  if (amount <= 0) return
  const { open, next } = await openPaymentVoucher(client, tenantId, `VRFND-${dnNo}`)
  if (open) return
  await postVoucher(client, tenantId, next, date, branchCode, [
    { coaCode: into || await accountFor(client, tenantId, 'cash'), debit: amount, credit: 0, narration: `Refund received — ${dnNo}` },
    { coaCode: await accountFor(client, tenantId, 'payable'), debit: 0, credit: amount, narration: `Refund received — ${dnNo}` },
  ])
}

export async function reverseDebitNoteRefund(client: PoolClient, tenantId: number, dnNo: string, date: string, branchCode: string) {
  const { open } = await openPaymentVoucher(client, tenantId, `VRFND-${dnNo}`)
  if (open) await reverseVoucher(client, tenantId, open, date, branchCode)
}
