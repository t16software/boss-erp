/**
 * Discount policy (Business Control → Discounts), per organisation in system_config.discount_policy:
 *
 *   salesEnabled / salesMaxPct      line discounts on proposals, proforma invoices and sales invoices
 *   posEnabled / posMaxLinePct      line discounts at the POS register
 *   posMaxBillPct                   the POS whole-bill discount, as % of the bill
 *
 * Enforced here on the server (the screens only hide / limit the fields). When an existing document
 * is edited, lines that keep the discount they were saved with are left alone — a later, stricter
 * policy doesn't stop old documents from being updated.
 */
import type { RequestHandler } from 'express'
import pool from '../db.js'
import { RuleError } from './sales-rules.js'

export type DiscountPolicy = {
  salesEnabled: boolean; salesMaxPct: number
  posEnabled: boolean; posMaxLinePct: number; posMaxBillPct: number
}
export const DISCOUNT_DEFAULTS: DiscountPolicy = { salesEnabled: true, salesMaxPct: 100, posEnabled: true, posMaxLinePct: 100, posMaxBillPct: 100 }

const pct = (v: unknown, fallback: number) => {
  const n = Number(v)
  return Number.isFinite(n) ? Math.min(100, Math.max(0, Math.round(n * 100) / 100)) : fallback
}

/** Stored policy merged over the defaults (bad values fall back) */
export function cleanPolicy(raw: unknown): DiscountPolicy {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const d = DISCOUNT_DEFAULTS
  return {
    salesEnabled: typeof r.salesEnabled === 'boolean' ? r.salesEnabled : d.salesEnabled,
    salesMaxPct: pct(r.salesMaxPct, d.salesMaxPct),
    posEnabled: typeof r.posEnabled === 'boolean' ? r.posEnabled : d.posEnabled,
    posMaxLinePct: pct(r.posMaxLinePct, d.posMaxLinePct),
    posMaxBillPct: pct(r.posMaxBillPct, d.posMaxBillPct),
  }
}

export async function loadDiscountPolicy(tenantId: number): Promise<DiscountPolicy> {
  const { rows } = await pool.query('SELECT discount_policy FROM system_config WHERE tenant_id = $1', [tenantId])
  return cleanPolicy(rows[0]?.discount_policy)
}

type Line = { productId?: unknown; productName?: unknown; description?: unknown; discountPct?: unknown }
const lineKey = (l: Line) => `${l.productId ?? ''}|${String(l.productName ?? l.description ?? '').trim().toLowerCase()}`

/** Refuse line discounts the policy doesn't allow (lines kept unchanged from `previous` pass) */
export function checkLineDiscounts(lines: Line[], enabled: boolean, maxPct: number, area: string, previous: Line[] = []) {
  const kept = new Set(previous.map(l => `${lineKey(l)}#${Number(l.discountPct) || 0}`))
  for (const [i, l] of lines.entries()) {
    const d = Number(l.discountPct) || 0
    if (d <= 0 || kept.has(`${lineKey(l)}#${d}`)) continue
    const name = String(l.productName ?? l.description ?? '').trim() || `Line ${i + 1}`
    if (!enabled) throw new RuleError(`Discounts are switched off for ${area} (Business Control → Discounts) — remove the ${d}% discount on "${name}".`)
    if (d > maxPct + 1e-9) throw new RuleError(`"${name}" has a ${d}% discount — the most allowed for ${area} is ${maxPct}% (Business Control → Discounts).`)
  }
}

/**
 * Guard for the sales document routes (proposals, proforma, invoices): checks body.items before
 * the save. On an edit, the document's saved lines are read from `table` so unchanged lines pass.
 */
export function salesDiscountGuard(table: 'proposals' | 'proforma_invoices' | 'sales_invoices'): RequestHandler {
  return async (req, _res, next) => {
    const items = (req.body as { items?: unknown })?.items
    if (!Array.isArray(items) || !items.some(l => Number((l as Line)?.discountPct) > 0)) return next()
    const policy = await loadDiscountPolicy(req.user!.tenantId)
    let previous: Line[] = []
    if (req.params.id) {
      const { rows: [prev] } = await pool.query(`SELECT items FROM ${table} WHERE id = $1 AND tenant_id = $2`, [Number(req.params.id), req.user!.tenantId])
      previous = Array.isArray(prev?.items) ? prev.items : []
    }
    checkLineDiscounts(items as Line[], policy.salesEnabled, policy.salesMaxPct, 'sales documents', previous)
    next()
  }
}

/** POS bill: line discounts and the whole-bill discount (amount → % of the lines' total) */
export async function checkPosDiscounts(tenantId: number, lines: Line[], billDiscountAmt: number, linesTotal: number) {
  const policy = await loadDiscountPolicy(tenantId)
  checkLineDiscounts(lines, policy.posEnabled, policy.posMaxLinePct, 'the POS')
  if (billDiscountAmt > 0) {
    if (!policy.posEnabled) throw new RuleError('Discounts are switched off for the POS (Business Control → Discounts) — remove the bill discount.')
    const billPct = linesTotal > 0 ? (billDiscountAmt / linesTotal) * 100 : 100
    if (billPct > policy.posMaxBillPct + 0.01) {
      throw new RuleError(`The bill discount is ${billPct.toFixed(2)}% of the bill — the most allowed at the POS is ${policy.posMaxBillPct}% (Business Control → Discounts).`)
    }
  }
}
