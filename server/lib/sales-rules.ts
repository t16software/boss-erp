/**
 * sales-rules.ts
 * Lifecycle rules for sales documents that carry side effects, plus helpers
 * for document numbering and ledger reversal.
 *
 * Mirrors src/modules/sales/salesFlow.ts — keep the two in sync.
 */
import type { PoolClient } from 'pg'
import { withAllBranches } from '../db.js'
import { seriesFor, nextSeriesNo } from './numberSeries.js'

type Transitions = Record<string, string[]>

export const DV_TRANSITIONS: Transitions = {
  Draft:        ['In Transit', 'Delivered', 'Cancelled'],
  'In Transit': ['Delivered', 'Draft', 'Cancelled'],
  Delivered:    ['Cancelled'],
  Cancelled:    [],
}

export const SINV_TRANSITIONS: Transitions = {
  Draft:     ['Posted', 'Paid', 'Cancelled'],
  Posted:    ['Paid', 'Overdue', 'Cancelled'],
  Overdue:   ['Paid', 'Posted', 'Cancelled'],
  Paid:      ['Posted'],
  Cancelled: [],
}

export const CN_TRANSITIONS: Transitions = {
  Draft:     ['Issued', 'Settled', 'Cancelled'],
  Issued:    ['Settled', 'Cancelled'],
  Settled:   ['Issued', 'Cancelled'],
  Cancelled: [],
}

/** Statuses in which an invoice / credit note is booked in the ledger */
export const SINV_BOOKED = ['Posted', 'Paid', 'Overdue']
export const CN_BOOKED   = ['Issued', 'Settled']

export class RuleError extends Error {
  status = 400
}

/**
 * 'YYYY-MM-DD' for a DATE value. pg returns DATE columns as local-midnight Date
 * objects, so toISOString() would shift them a day back in IST — use local parts.
 */
export function sqlDate(d: unknown): string {
  if (d instanceof Date) {
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  }
  return String(d ?? '').slice(0, 10)
}

export const todayStr = () => sqlDate(new Date())

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/
export function assertDate(label: string, value: unknown): string {
  const s = sqlDate(value)
  if (!DATE_RE.test(s) || Number.isNaN(Date.parse(s))) throw new RuleError(`${label} is missing or not a valid date.`)
  return s
}

/** Days of credit from a payment-terms label: "Immediate" → 0, "Net 30" / "30 days" → 30. */
export function termsToDays(terms: unknown): number {
  const m = String(terms ?? '').match(/\d+/)
  return m ? Number(m[0]) : 0
}

export function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00`)
  d.setDate(d.getDate() + days)
  return sqlDate(d)
}

// ── Line items & totals (mirrors calcItem in src/modules/sales/InvoiceTab.tsx) ──

export type TaxMode = 'exclusive' | 'inclusive' | 'exempt'

const r2 = (n: number) => Math.round(n * 100) / 100

/**
 * Recalculate every line and the document totals from qty / price / discount / tax %,
 * so stored totals and ledger postings can never disagree with the line items.
 */
export function computeTotals(rawItems: unknown, taxModeIn: unknown) {
  const taxMode: TaxMode = taxModeIn === 'inclusive' || taxModeIn === 'exempt' ? taxModeIn : 'exclusive'
  const list = Array.isArray(rawItems) ? rawItems as Record<string, unknown>[] : []
  const items = list
    .filter(i => String(i.productName ?? i.product_name ?? '').trim() !== '')
    .map((i, idx) => {
      const name        = String(i.productName ?? i.product_name).trim()
      const qty         = Number(i.qty)
      const unitPrice   = Number(i.unitPrice ?? i.unit_price ?? 0)
      const discountPct = Number(i.discountPct ?? i.discount_pct ?? 0)
      const taxPct      = taxMode === 'exempt' ? 0 : Number(i.taxPct ?? i.tax_pct ?? 0)
      if (!(qty > 0))                                throw new RuleError(`Line ${idx + 1} (${name}): quantity must be more than zero.`)
      if (!(unitPrice >= 0))                         throw new RuleError(`Line ${idx + 1} (${name}): price can't be negative.`)
      if (!(discountPct >= 0 && discountPct <= 100)) throw new RuleError(`Line ${idx + 1} (${name}): discount must be between 0 and 100%.`)
      if (!(taxPct >= 0 && taxPct <= 100))           throw new RuleError(`Line ${idx + 1} (${name}): tax must be between 0 and 100%.`)

      const amount         = qty * unitPrice
      const discountAmount = amount * discountPct / 100
      const afterDiscount  = amount - discountAmount
      const taxAmount = taxMode === 'exempt'    ? 0
                      : taxMode === 'inclusive' ? afterDiscount * taxPct / (100 + taxPct)
                      :                           afterDiscount * taxPct / 100
      const total = taxMode === 'exclusive' ? afterDiscount + taxAmount : afterDiscount
      return { ...i, productName: name, qty, unitPrice, discountPct, taxPct,
               amount: r2(amount), discountAmount: r2(discountAmount), taxAmount: r2(taxAmount), total: r2(total) }
    })
  const sum = (k: 'amount' | 'discountAmount' | 'taxAmount' | 'total') => r2(items.reduce((s, i) => s + i[k], 0))
  return {
    taxMode, items,
    subtotal: sum('amount'), totalDiscount: sum('discountAmount'), totalTax: sum('taxAmount'), grandTotal: sum('total'),
  }
}

export function assertTransition(kind: string, map: Transitions, from: string, to: string) {
  if (from === to) return
  if (!(map[from] ?? []).includes(to)) {
    const allowed = map[from]?.length ? map[from].join(', ') : 'none'
    throw new RuleError(`Can't change ${kind} from ${from} to ${to}. Allowed: ${allowed}.`)
  }
}

/**
 * Next document number for a table, unique across live AND soft-deleted rows. A number the
 * caller gives is used when it is free. Otherwise: tables with a number series (Business Control
 * → Number Series, lib/numberSeries.ts) follow the organisation's prefix / digits / start; others
 * keep the given prefix and zero padding. Serialised per tenant + table with a transaction-scoped
 * advisory lock.
 */
export async function nextDocNo(
  client: PoolClient,
  table: string,
  column: string,
  tenantId: number,
  requested: unknown,
  fallbackPrefix: string,
  minWidth = 4,
): Promise<string> {
  await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`${table}:${tenantId}`])
  // Numbers are unique across the organisation, so look past the user's branch
  return withAllBranches(client, async () => {
    const want = typeof requested === 'string' ? requested.trim() : ''
    if (want) {
      const { rowCount } = await client.query(
        `SELECT 1 FROM ${table} WHERE tenant_id = $1 AND ${column} = $2`, [tenantId, want])
      if (!rowCount) return want
    }
    const series = seriesFor(table, column)
    if (series) return nextSeriesNo(client, series, tenantId)
    const prefix = (want.match(/^\D*/)?.[0] || fallbackPrefix)
    const { rows } = await client.query(
      `SELECT COALESCE(MAX(NULLIF(regexp_replace(${column}, '\\D', '', 'g'), '')::bigint), 0) AS max
         FROM ${table} WHERE tenant_id = $1 AND ${column} LIKE $2`,
      [tenantId, `${prefix}%`],
    )
    const width = Math.max(minWidth, (want.match(/\d+$/)?.[0].length ?? 0))
    return `${prefix}${String(Number(rows[0].max) + 1).padStart(width, '0')}`
  })
}

/** Post the mirror image of every line in a voucher (debit ↔ credit) */
export async function reverseVoucher(
  client: PoolClient,
  tenantId: number,
  voucherNo: string,
  date: string,
  branchCode: string,
) {
  const revNo = `REV-${voucherNo}`
  const { rowCount: already } = await client.query(
    'SELECT 1 FROM ledger_entries WHERE tenant_id = $1 AND voucher_no = $2 LIMIT 1', [tenantId, revNo])
  if (already) return
  const { rows } = await client.query(
    'SELECT coa_code, debit, credit FROM ledger_entries WHERE tenant_id = $1 AND voucher_no = $2',
    [tenantId, voucherNo])
  for (const r of rows) {
    await client.query(
      `INSERT INTO ledger_entries (tenant_id, voucher_no, date, coa_code, debit, credit, branch_code, narration)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [tenantId, revNo, date, r.coa_code, Number(r.credit), Number(r.debit), branchCode ?? '', `Reversal of ${voucherNo}`])
  }
}

/** True when the voucher has entries and has not been reversed yet */
export async function isVoucherOpen(client: PoolClient, tenantId: number, voucherNo: string) {
  const { rows } = await client.query(
    `SELECT
       EXISTS(SELECT 1 FROM ledger_entries WHERE tenant_id = $1 AND voucher_no = $2) AS posted,
       EXISTS(SELECT 1 FROM ledger_entries WHERE tenant_id = $1 AND voucher_no = 'REV-' || $2) AS reversed`,
    [tenantId, voucherNo])
  return rows[0].posted && !rows[0].reversed
}
