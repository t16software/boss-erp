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

/** Vendor paid in full: DR Accounts Payable, CR Cash/Bank. Vouchers PAY-<doc>, PAY-<doc>-2, … */
export async function postVendorPayment(
  client: PoolClient, tenantId: number, pinvNo: string, date: string, branchCode: string, amount: number,
) {
  if (amount <= 0) return
  const { open, next } = await openPaymentVoucher(client, tenantId, `PAY-${pinvNo}`)
  if (open) return
  await postVoucher(client, tenantId, next, date, branchCode, [
    { coaCode: await accountFor(client, tenantId, 'payable'), debit: amount, credit: 0, narration: `Payment to vendor — ${pinvNo}` },
    { coaCode: await accountFor(client, tenantId, 'cash'),    debit: 0, credit: amount, narration: `Payment to vendor — ${pinvNo}` },
  ])
}

export async function reverseVendorPayment(client: PoolClient, tenantId: number, pinvNo: string, date: string, branchCode: string) {
  const { open } = await openPaymentVoucher(client, tenantId, `PAY-${pinvNo}`)
  if (open) await reverseVoucher(client, tenantId, open, date, branchCode)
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
  client: PoolClient, tenantId: number, dnNo: string, date: string, branchCode: string, amount: number,
) {
  if (amount <= 0) return
  const { open, next } = await openPaymentVoucher(client, tenantId, `VRFND-${dnNo}`)
  if (open) return
  await postVoucher(client, tenantId, next, date, branchCode, [
    { coaCode: await accountFor(client, tenantId, 'cash'),    debit: amount, credit: 0, narration: `Refund received — ${dnNo}` },
    { coaCode: await accountFor(client, tenantId, 'payable'), debit: 0, credit: amount, narration: `Refund received — ${dnNo}` },
  ])
}

export async function reverseDebitNoteRefund(client: PoolClient, tenantId: number, dnNo: string, date: string, branchCode: string) {
  const { open } = await openPaymentVoucher(client, tenantId, `VRFND-${dnNo}`)
  if (open) await reverseVoucher(client, tenantId, open, date, branchCode)
}
