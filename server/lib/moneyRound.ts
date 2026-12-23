/**
 * Money in paise: at most 2 decimals (₹99.99, never ₹99.98856966). Document bodies are cleaned before any route
 * sees them — the line money (unit price, amount, discount, GST, total) and the document totals — so documents
 * saved as sent (proposals, packing lists, proforma, purchase requests / quotations / orders) store paise too.
 * Mounted on /api/sales-flow and /api/purchase-flow (server/index.ts). Quantities are left as they are.
 */
import type { RequestHandler } from 'express'

const LINE_MONEY = ['unitPrice', 'unit_price', 'amount', 'discountAmount', 'discount_amount', 'taxAmount', 'tax_amount', 'total', 'price', 'rate', 'unitCost', 'unit_cost']
const DOC_MONEY = ['subtotal', 'totalDiscount', 'total_discount', 'totalTax', 'total_tax', 'grandTotal', 'grand_total', 'amount', 'orderDiscountAmt']

/** 99.98856966 → 99.99; anything that isn't a number is left for the usual checks */
export const paise = (v: unknown): unknown => {
  if (typeof v !== 'number' && typeof v !== 'string') return v
  if (v === '' || (typeof v === 'string' && !/^\s*-?\d+(\.\d+)?\s*$/.test(v))) return v
  const n = Number(v)
  if (!Number.isFinite(n)) return v
  const r = Math.round((n + Number.EPSILON) * 100) / 100
  return typeof v === 'string' ? String(r) : r
}

export function roundLineMoney(items: unknown): unknown {
  if (!Array.isArray(items)) return items
  return items.map(i => {
    if (!i || typeof i !== 'object' || Array.isArray(i)) return i
    const l = { ...(i as Record<string, unknown>) }
    for (const k of LINE_MONEY) if (k in l) l[k] = paise(l[k])
    return l
  })
}

export const roundMoneyInBody: RequestHandler = (req, _res, next) => {
  if ((req.method === 'POST' || req.method === 'PUT' || req.method === 'PATCH') && req.body && typeof req.body === 'object' && !Array.isArray(req.body)) {
    const b = req.body as Record<string, unknown>
    if (Array.isArray(b.items)) b.items = roundLineMoney(b.items)
    for (const k of DOC_MONEY) if (k in b) b[k] = paise(b[k])
  }
  next()
}
