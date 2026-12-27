/**
 * Business Reports — /api/reports/:report?from=YYYY-MM-DD&to=YYYY-MM-DD&branch=CODE
 *   report = sales | purchases | inventory | finance | customers | vendors | gst
 *
 * Every figure is computed here in SQL from posted documents only (cancelled / draft / deleted
 * documents never count). Each response carries the chosen period AND the previous period of the
 * same length, so the screen can show the change for every KPI, plus a trend series bucketed by
 * day (ranges up to 62 days) or month.
 */
import { Router, type Request } from 'express'
import pool from '../db.js'
import { authenticate } from '../middleware/auth.js'
import { RuleError } from '../lib/sales-rules.js'

const router = Router()
router.use(authenticate)

type Row = Record<string, unknown>
const r2 = (n: number) => Math.round(n * 100) / 100
const num = (v: unknown) => Number(v) || 0
const DAY = 86_400_000
const iso = (d: Date) => d.toISOString().slice(0, 10)
const addDays = (s: string, n: number) => iso(new Date(Date.parse(`${s}T00:00:00Z`) + n * DAY))

/** Postgres rows with numeric strings turned into numbers (keys listed in `nums`) */
async function q(sql: string, params: unknown[], nums: string[] = []): Promise<Row[]> {
  const { rows } = await pool.query(sql, params)
  return rows.map(r => { for (const k of nums) r[k] = num(r[k]); return r })
}
async function one(sql: string, params: unknown[]): Promise<Record<string, number>> {
  const { rows } = await pool.query(sql, params)
  return Object.fromEntries(Object.entries(rows[0] ?? {}).map(([k, v]) => [k, num(v)]))
}

type Period = { from: string; to: string; prevFrom: string; prevTo: string; days: number; grain: 'day' | 'month'; branch: string; tenant: number }

function period(req: Request): Period {
  const qs = req.query as Record<string, string | undefined>
  const re = /^\d{4}-\d{2}-\d{2}$/
  const today = iso(new Date())
  const to = re.test(qs.to ?? '') ? qs.to! : today
  const from = re.test(qs.from ?? '') ? qs.from! : `${to.slice(0, 8)}01`
  if (from > to) throw new RuleError('"From" date must be on or before the "To" date.')
  const days = Math.round((Date.parse(to) - Date.parse(from)) / DAY) + 1
  if (days > 3700) throw new RuleError('Choose a period of 10 years or less.')
  const prevTo = addDays(from, -1)
  const branch = String(qs.branch ?? '').trim().slice(0, 20)
  return { from, to, prevTo, prevFrom: addDays(prevTo, -(days - 1)), days, grain: days <= 62 ? 'day' : 'month', branch, tenant: req.user!.tenantId }
}

/**
 * Buckets for the trend chart: current period buckets with the matching previous-period bucket
 * (same position), e.g. day 3 of this month vs day 3 of last month.
 */
function buckets(p: Period) {
  const out: { key: string; prevKey: string; label: string }[] = []
  if (p.grain === 'day') {
    for (let i = 0; i < p.days; i++) {
      const d = addDays(p.from, i)
      out.push({ key: d, prevKey: addDays(p.prevFrom, i), label: new Date(`${d}T00:00:00Z`).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', timeZone: 'UTC' }) })
    }
  } else {
    const start = new Date(`${p.from.slice(0, 7)}-01T00:00:00Z`), end = new Date(`${p.to.slice(0, 7)}-01T00:00:00Z`)
    const months = (end.getUTCFullYear() - start.getUTCFullYear()) * 12 + end.getUTCMonth() - start.getUTCMonth() + 1
    const prevStart = new Date(`${p.prevFrom.slice(0, 7)}-01T00:00:00Z`)
    for (let i = 0; i < months; i++) {
      const k = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + i, 1))
      const pk = new Date(Date.UTC(prevStart.getUTCFullYear(), prevStart.getUTCMonth() + i, 1))
      out.push({ key: iso(k).slice(0, 7), prevKey: iso(pk).slice(0, 7), label: k.toLocaleDateString('en-IN', { month: 'short', year: '2-digit', timeZone: 'UTC' }) })
    }
  }
  return out
}
/** SQL expression for a row's bucket key */
const bucketSql = (p: Period, col = 'date') => (p.grain === 'day' ? `to_char(${col}, 'YYYY-MM-DD')` : `to_char(${col}, 'YYYY-MM')`)

/** Merge "key → value" rows of the current and previous period into the chart series */
function series(p: Period, cur: Row[], prev: Row[], fields: string[]) {
  const idx = (rows: Row[]) => new Map(rows.map(r => [String(r.k), r]))
  const c = idx(cur), v = idx(prev)
  return buckets(p).map(b => {
    const row: Record<string, string | number> = { label: b.label }
    for (const f of fields) { row[f] = num(c.get(b.key)?.[f]); row[`prev_${f}`] = num(v.get(b.prevKey)?.[f]) }
    return row
  })
}

/** Share of a total, for "top" tables */
const withShare = (rows: Row[], key: string) => {
  const total = rows.reduce((s, r) => s + num(r[key]), 0)
  return rows.map(r => ({ ...r, share: total ? num(r[key]) / total : 0 }))
}

const SALES_OK = `deleted_at IS NULL AND status NOT IN ('Cancelled', 'Draft')`
const PURCH_OK = `deleted_at IS NULL AND status NOT IN ('Cancelled', 'Draft')`
const BR = (n: number, col = 'branch_code') => `($${n} = '' OR ${col} = $${n})`
const ITEM_NAME = `COALESCE(NULLIF(it->>'productName', ''), NULLIF(it->>'description', ''), 'Item')`
const ITEM_NET = `(COALESCE((it->>'amount')::numeric, 0) - COALESCE((it->>'discountAmount')::numeric, 0))`
/** A line's taxable value: its total less its tax — right for tax-exclusive, tax-inclusive and exempt prices alike */
const ITEM_TAXABLE = `(CASE WHEN it ? 'total' THEN COALESCE((it->>'total')::numeric, 0) - COALESCE((it->>'taxAmount')::numeric, 0) ELSE ${ITEM_NET} END)`
const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
const AGING = [
  { label: 'Not yet due', min: -100000, max: 0 },
  { label: '1–30 days', min: 1, max: 30 },
  { label: '31–60 days', min: 31, max: 60 },
  { label: '61–90 days', min: 61, max: 90 },
  { label: 'Over 90 days', min: 91, max: 100000 },
]
const agingRows = (rows: Row[]) => AGING.map(a => {
  const inBucket = rows.filter(r => num(r.days) >= a.min && num(r.days) <= a.max)
  return { bucket: a.label, amount: inBucket.reduce((s, r) => s + num(r.amount), 0), count: inBucket.length }
})

// ── Sales ─────────────────────────────────────────────────────────────────────
async function sales(p: Period) {
  const totals = (from: string, to: string) => one(`
    SELECT COALESCE(SUM(grand_total), 0) gross, COALESCE(SUM(subtotal), 0) taxable, COALESCE(SUM(total_tax), 0) tax,
           COALESCE(SUM(total_discount), 0) discount, COUNT(*) invoices, COUNT(DISTINCT customer_id) customers,
           COALESCE(SUM(grand_total) FILTER (WHERE status = 'Paid'), 0) collected,
           COALESCE(SUM(grand_total) FILTER (WHERE status <> 'Paid'), 0) unpaid,
           COALESCE(SUM(grand_total) FILTER (WHERE pos_order_id IS NOT NULL), 0) pos,
           COALESCE(SUM((SELECT SUM(COALESCE((it->>'qty')::numeric, 0)) FROM jsonb_array_elements(COALESCE(items, '[]'::jsonb)) it)), 0) units
      FROM sales_invoices WHERE tenant_id = $1 AND date BETWEEN $2 AND $3 AND ${BR(4)} AND ${SALES_OK}`, [p.tenant, from, to, p.branch])
  const credits = (from: string, to: string) => one(`
    SELECT COALESCE(SUM(amount), 0) amount, COUNT(*) n FROM credit_notes
     WHERE tenant_id = $1 AND date BETWEEN $2 AND $3 AND ${BR(4)} AND deleted_at IS NULL AND status <> 'Cancelled'`, [p.tenant, from, to, p.branch])
  const quotes = (from: string, to: string) => one(`
    SELECT COUNT(*) n, COUNT(*) FILTER (WHERE status = 'Accepted') accepted, COALESCE(SUM(grand_total), 0) value
      FROM proposals WHERE tenant_id = $1 AND date BETWEEN $2 AND $3 AND ${BR(4)} AND deleted_at IS NULL`, [p.tenant, from, to, p.branch])
  const trend = (from: string, to: string) => q(`
    SELECT ${bucketSql(p)} k, SUM(grand_total) revenue, COUNT(*) invoices FROM sales_invoices
     WHERE tenant_id = $1 AND date BETWEEN $2 AND $3 AND ${BR(4)} AND ${SALES_OK} GROUP BY 1`, [p.tenant, from, to, p.branch])

  const [cur, prev, cn, prevCn, qt, prevQt, tCur, tPrev] = await Promise.all([
    totals(p.from, p.to), totals(p.prevFrom, p.prevTo), credits(p.from, p.to), credits(p.prevFrom, p.prevTo),
    quotes(p.from, p.to), quotes(p.prevFrom, p.prevTo), trend(p.from, p.to), trend(p.prevFrom, p.prevTo),
  ])
  const args = [p.tenant, p.from, p.to, p.branch]
  const [topCustomers, topProducts, byBranch, byWeekday, byStatus, agingRaw, byChannel] = await Promise.all([
    q(`SELECT COALESCE(c.name, 'Walk-in customer') name, SUM(s.grand_total) revenue, COUNT(*) invoices,
              SUM(s.grand_total) FILTER (WHERE s.status <> 'Paid') unpaid
         FROM sales_invoices s LEFT JOIN customers c ON c.id = s.customer_id
        WHERE s.tenant_id = $1 AND s.date BETWEEN $2 AND $3 AND ${BR(4, 's.branch_code')} AND s.deleted_at IS NULL AND s.status NOT IN ('Cancelled', 'Draft')
        GROUP BY 1 ORDER BY 2 DESC LIMIT 10`, args, ['revenue', 'invoices', 'unpaid']),
    q(`SELECT ${ITEM_NAME} name, SUM(COALESCE((it->>'qty')::numeric, 0)) qty, SUM(${ITEM_NET}) revenue, COUNT(DISTINCT s.id) invoices
         FROM sales_invoices s, jsonb_array_elements(COALESCE(s.items, '[]'::jsonb)) it
        WHERE s.tenant_id = $1 AND s.date BETWEEN $2 AND $3 AND ${BR(4, 's.branch_code')} AND s.deleted_at IS NULL AND s.status NOT IN ('Cancelled', 'Draft')
        GROUP BY 1 ORDER BY 3 DESC LIMIT 10`, args, ['qty', 'revenue', 'invoices']),
    q(`SELECT COALESCE(NULLIF(branch_code, ''), 'No branch') branch, SUM(grand_total) revenue, COUNT(*) invoices
         FROM sales_invoices WHERE tenant_id = $1 AND date BETWEEN $2 AND $3 AND ${BR(4)} AND ${SALES_OK} GROUP BY 1 ORDER BY 2 DESC`, args, ['revenue', 'invoices']),
    q(`SELECT EXTRACT(ISODOW FROM date)::int k, SUM(grand_total) revenue, COUNT(*) invoices
         FROM sales_invoices WHERE tenant_id = $1 AND date BETWEEN $2 AND $3 AND ${BR(4)} AND ${SALES_OK} GROUP BY 1`, args, ['revenue', 'invoices']),
    q(`SELECT status, COUNT(*) count, SUM(grand_total) amount
         FROM sales_invoices WHERE tenant_id = $1 AND date BETWEEN $2 AND $3 AND ${BR(4)} AND deleted_at IS NULL GROUP BY 1 ORDER BY 3 DESC`, args, ['count', 'amount']),
    // Receivables as at the end of the period (all unpaid invoices dated up to then)
    q(`SELECT grand_total amount, ($3::date - COALESCE(due_date, date)) days
         FROM sales_invoices WHERE tenant_id = $1 AND date <= $3 AND ${BR(4)} AND ${SALES_OK} AND status <> 'Paid' AND $2::date IS NOT NULL`, args, ['amount', 'days']),
    q(`SELECT CASE WHEN pos_order_id IS NOT NULL THEN 'POS / counter' ELSE 'Invoices' END channel, SUM(grand_total) revenue, COUNT(*) invoices
         FROM sales_invoices WHERE tenant_id = $1 AND date BETWEEN $2 AND $3 AND ${BR(4)} AND ${SALES_OK} GROUP BY 1`, args, ['revenue', 'invoices']),
  ])
  const net = cur.gross - cn.amount, prevNet = prev.gross - prevCn.amount
  const wd = new Map(byWeekday.map(r => [num(r.k), r]))
  const aging = agingRows(agingRaw)
  return {
    kpis: {
      net: [net, prevNet], gross: [cur.gross, prev.gross], invoices: [cur.invoices, prev.invoices],
      avgInvoice: [cur.invoices ? cur.gross / cur.invoices : 0, prev.invoices ? prev.gross / prev.invoices : 0],
      customers: [cur.customers, prev.customers], units: [cur.units, prev.units],
      taxable: [cur.taxable, prev.taxable], tax: [cur.tax, prev.tax], discount: [cur.discount, prev.discount],
      creditNotes: [cn.amount, prevCn.amount], returnRate: [cur.gross ? cn.amount / cur.gross : 0, prev.gross ? prevCn.amount / prev.gross : 0],
      collected: [cur.collected, prev.collected], collectionRate: [cur.gross ? cur.collected / cur.gross : 0, prev.gross ? prev.collected / prev.gross : 0],
      receivable: [aging.reduce((s, a) => s + a.amount, 0), 0], overdue: [aging.slice(1).reduce((s, a) => s + a.amount, 0), 0],
      posShare: [cur.gross ? cur.pos / cur.gross : 0, prev.gross ? prev.pos / prev.gross : 0],
      quotes: [qt.n, prevQt.n], quoteValue: [qt.value, prevQt.value], quoteWin: [qt.n ? qt.accepted / qt.n : 0, prevQt.n ? prevQt.accepted / prevQt.n : 0],
      dailyAvg: [net / p.days, prevNet / p.days],
    },
    series: series(p, tCur, tPrev, ['revenue', 'invoices']),
    topCustomers: withShare(topCustomers, 'revenue'), topProducts: withShare(topProducts, 'revenue'),
    byBranch: withShare(byBranch, 'revenue'), byChannel: withShare(byChannel, 'revenue'), byStatus,
    byWeekday: WEEKDAYS.map((d, i) => ({ day: d, revenue: num(wd.get(i + 1)?.revenue), invoices: num(wd.get(i + 1)?.invoices) })),
    aging,
  }
}

// ── Purchases ─────────────────────────────────────────────────────────────────
async function purchases(p: Period) {
  const totals = (from: string, to: string) => one(`
    SELECT COALESCE(SUM(grand_total), 0) spend, COALESCE(SUM(subtotal), 0) taxable, COALESCE(SUM(total_tax), 0) tax,
           COUNT(*) bills, COUNT(DISTINCT vendor_id) vendors,
           COALESCE(SUM(grand_total) FILTER (WHERE status = 'Paid'), 0) paid,
           COALESCE(SUM((SELECT SUM(COALESCE((it->>'qty')::numeric, 0)) FROM jsonb_array_elements(COALESCE(items, '[]'::jsonb)) it)), 0) units
      FROM purchase_invoices WHERE tenant_id = $1 AND date BETWEEN $2 AND $3 AND ${BR(4)} AND ${PURCH_OK}`, [p.tenant, from, to, p.branch])
  const debits = (from: string, to: string) => one(`
    SELECT COALESCE(SUM(COALESCE(grand_total, amount)), 0) amount, COUNT(*) n FROM debit_notes
     WHERE tenant_id = $1 AND date BETWEEN $2 AND $3 AND ${BR(4)} AND deleted_at IS NULL AND status <> 'Cancelled'`, [p.tenant, from, to, p.branch])
  const pipeline = (from: string, to: string) => one(`
    SELECT (SELECT COUNT(*) FROM purchase_flow_orders WHERE tenant_id = $1 AND date BETWEEN $2 AND $3 AND ${BR(4)} AND deleted_at IS NULL AND status <> 'Cancelled') pos,
           (SELECT COALESCE(SUM(grand_total), 0) FROM purchase_flow_orders WHERE tenant_id = $1 AND date BETWEEN $2 AND $3 AND ${BR(4)} AND deleted_at IS NULL AND status <> 'Cancelled') po_value,
           (SELECT COUNT(*) FROM grns WHERE tenant_id = $1 AND date BETWEEN $2 AND $3 AND ${BR(4)} AND deleted_at IS NULL AND status <> 'Cancelled') grns,
           (SELECT COALESCE(SUM(grand_total), 0) FROM grns WHERE tenant_id = $1 AND date BETWEEN $2 AND $3 AND ${BR(4)} AND deleted_at IS NULL AND status <> 'Cancelled') grn_value`,
    [p.tenant, from, to, p.branch])
  const trend = (from: string, to: string) => q(`
    SELECT ${bucketSql(p)} k, SUM(grand_total) spend, COUNT(*) bills FROM purchase_invoices
     WHERE tenant_id = $1 AND date BETWEEN $2 AND $3 AND ${BR(4)} AND ${PURCH_OK} GROUP BY 1`, [p.tenant, from, to, p.branch])

  const [cur, prev, dn, prevDn, pl, prevPl, tCur, tPrev] = await Promise.all([
    totals(p.from, p.to), totals(p.prevFrom, p.prevTo), debits(p.from, p.to), debits(p.prevFrom, p.prevTo),
    pipeline(p.from, p.to), pipeline(p.prevFrom, p.prevTo), trend(p.from, p.to), trend(p.prevFrom, p.prevTo),
  ])
  const args = [p.tenant, p.from, p.to, p.branch]
  const [topVendors, topItems, byBranch, byStatus, agingRaw, openPos] = await Promise.all([
    q(`SELECT COALESCE(v.name, '—') name, SUM(i.grand_total) spend, COUNT(*) bills, SUM(i.grand_total) FILTER (WHERE i.status <> 'Paid') unpaid
         FROM purchase_invoices i LEFT JOIN vendors v ON v.id = i.vendor_id
        WHERE i.tenant_id = $1 AND i.date BETWEEN $2 AND $3 AND ${BR(4, 'i.branch_code')} AND i.deleted_at IS NULL AND i.status NOT IN ('Cancelled', 'Draft')
        GROUP BY 1 ORDER BY 2 DESC LIMIT 10`, args, ['spend', 'bills', 'unpaid']),
    q(`SELECT ${ITEM_NAME} name, SUM(COALESCE((it->>'qty')::numeric, 0)) qty, SUM(${ITEM_NET}) spend,
              CASE WHEN SUM(COALESCE((it->>'qty')::numeric, 0)) > 0 THEN SUM(${ITEM_NET}) / SUM(COALESCE((it->>'qty')::numeric, 0)) ELSE 0 END avg_cost
         FROM purchase_invoices i, jsonb_array_elements(COALESCE(i.items, '[]'::jsonb)) it
        WHERE i.tenant_id = $1 AND i.date BETWEEN $2 AND $3 AND ${BR(4, 'i.branch_code')} AND i.deleted_at IS NULL AND i.status NOT IN ('Cancelled', 'Draft')
        GROUP BY 1 ORDER BY 3 DESC LIMIT 10`, args, ['qty', 'spend', 'avg_cost']),
    q(`SELECT COALESCE(NULLIF(branch_code, ''), 'No branch') branch, SUM(grand_total) spend, COUNT(*) bills
         FROM purchase_invoices WHERE tenant_id = $1 AND date BETWEEN $2 AND $3 AND ${BR(4)} AND ${PURCH_OK} GROUP BY 1 ORDER BY 2 DESC`, args, ['spend', 'bills']),
    q(`SELECT status, COUNT(*) count, SUM(grand_total) amount
         FROM purchase_invoices WHERE tenant_id = $1 AND date BETWEEN $2 AND $3 AND ${BR(4)} AND deleted_at IS NULL GROUP BY 1 ORDER BY 3 DESC`, args, ['count', 'amount']),
    q(`SELECT grand_total amount, ($3::date - COALESCE(due_date, date)) days
         FROM purchase_invoices WHERE tenant_id = $1 AND date <= $3 AND ${BR(4)} AND ${PURCH_OK} AND status <> 'Paid' AND $2::date IS NOT NULL`, args, ['amount', 'days']),
    // Orders not yet received (no GRN against them)
    one(`SELECT COUNT(*) n, COALESCE(SUM(o.grand_total), 0) value FROM purchase_flow_orders o
          WHERE o.tenant_id = $1 AND o.date <= $3 AND ${BR(4, 'o.branch_code')} AND o.deleted_at IS NULL AND o.status NOT IN ('Cancelled', 'Draft', 'Closed')
            AND $2::date IS NOT NULL AND NOT EXISTS (SELECT 1 FROM grns g WHERE g.pf_po_id = o.id AND g.deleted_at IS NULL AND g.status <> 'Cancelled')`, args),
  ])
  const aging = agingRows(agingRaw)
  return {
    kpis: {
      net: [cur.spend - dn.amount, prev.spend - prevDn.amount], spend: [cur.spend, prev.spend], bills: [cur.bills, prev.bills],
      avgBill: [cur.bills ? cur.spend / cur.bills : 0, prev.bills ? prev.spend / prev.bills : 0],
      vendors: [cur.vendors, prev.vendors], units: [cur.units, prev.units], taxable: [cur.taxable, prev.taxable], inputTax: [cur.tax, prev.tax],
      debitNotes: [dn.amount, prevDn.amount], paid: [cur.paid, prev.paid],
      payable: [aging.reduce((s, a) => s + a.amount, 0), 0], overdue: [aging.slice(1).reduce((s, a) => s + a.amount, 0), 0],
      pos: [pl.pos, prevPl.pos], poValue: [pl.po_value, prevPl.po_value], grns: [pl.grns, prevPl.grns], grnValue: [pl.grn_value, prevPl.grn_value],
      openPos: [openPos.n, 0], openPoValue: [openPos.value, 0],
    },
    series: series(p, tCur, tPrev, ['spend', 'bills']),
    topVendors: withShare(topVendors, 'spend'), topItems: withShare(topItems, 'spend'), byBranch: withShare(byBranch, 'spend'), byStatus, aging,
  }
}

// ── Inventory ─────────────────────────────────────────────────────────────────
const IN_TYPES = ['Purchase Receipt', 'Adjustment In', 'Opening Stock', 'Transfer In', 'Sales Return']
async function inventory(p: Period) {
  const stock = await one(`
    SELECT COUNT(*) skus, COALESCE(SUM(GREATEST(stock_qty, 0) * purchase_price), 0) cost_value, COALESCE(SUM(GREATEST(stock_qty, 0) * selling_price), 0) retail_value,
           COALESCE(SUM(GREATEST(stock_qty, 0)), 0) units, COUNT(*) FILTER (WHERE stock_qty <= 0) out_of_stock,
           COUNT(*) FILTER (WHERE stock_qty > 0 AND reorder_level > 0 AND stock_qty <= reorder_level) low_stock
      FROM products WHERE tenant_id = $1 AND deleted_at IS NULL AND COALESCE(type, '') NOT ILIKE 'service%'`, [p.tenant])
  const moves = (from: string, to: string) => one(`
    SELECT COALESCE(SUM(qty) FILTER (WHERE type = ANY($5)), 0) qty_in, COALESCE(SUM(qty) FILTER (WHERE NOT type = ANY($5)), 0) qty_out,
           COALESCE(SUM(total_cost) FILTER (WHERE type = ANY($5)), 0) value_in, COALESCE(SUM(total_cost) FILTER (WHERE NOT type = ANY($5)), 0) value_out,
           COALESCE(SUM(total_cost) FILTER (WHERE type = 'Sales Delivery'), 0) cogs, COUNT(*) movements
      FROM stock_movements WHERE tenant_id = $1 AND date BETWEEN $2 AND $3 AND ${BR(4)}`, [p.tenant, from, to, p.branch, IN_TYPES])
  const trend = (from: string, to: string) => q(`
    SELECT ${bucketSql(p)} k, COALESCE(SUM(qty) FILTER (WHERE type = ANY($5)), 0) qty_in, COALESCE(SUM(qty) FILTER (WHERE NOT type = ANY($5)), 0) qty_out
      FROM stock_movements WHERE tenant_id = $1 AND date BETWEEN $2 AND $3 AND ${BR(4)} GROUP BY 1`, [p.tenant, from, to, p.branch, IN_TYPES])
  const args = [p.tenant, p.from, p.to, p.branch]
  const [cur, prev, tCur, tPrev, byType, topMoving, slow, lowList, valuable] = await Promise.all([
    moves(p.from, p.to), moves(p.prevFrom, p.prevTo), trend(p.from, p.to), trend(p.prevFrom, p.prevTo),
    q(`SELECT type, COUNT(*) count, SUM(qty) qty, SUM(total_cost) value FROM stock_movements
        WHERE tenant_id = $1 AND date BETWEEN $2 AND $3 AND ${BR(4)} GROUP BY 1 ORDER BY 3 DESC`, args, ['count', 'qty', 'value']),
    q(`SELECT product_name name, SUM(qty) qty, SUM(total_cost) value, COUNT(*) moves FROM stock_movements
        WHERE tenant_id = $1 AND date BETWEEN $2 AND $3 AND ${BR(4)} AND type = 'Sales Delivery' GROUP BY 1 ORDER BY 2 DESC LIMIT 10`, args, ['qty', 'value', 'moves']),
    // In stock but nothing sold in the period — capital tied up
    q(`SELECT pr.name, pr.stock_qty qty, pr.stock_qty * pr.purchase_price value,
              (SELECT MAX(m.date) FROM stock_movements m WHERE m.tenant_id = pr.tenant_id AND m.product_id = pr.id AND m.type = 'Sales Delivery') last_sold
         FROM products pr WHERE pr.tenant_id = $1 AND pr.deleted_at IS NULL AND pr.stock_qty > 0 AND COALESCE(pr.type, '') NOT ILIKE 'service%'
          AND $4::text IS NOT NULL
          AND NOT EXISTS (SELECT 1 FROM stock_movements m WHERE m.tenant_id = pr.tenant_id AND m.product_id = pr.id AND m.type = 'Sales Delivery' AND m.date BETWEEN $2 AND $3)
        ORDER BY 3 DESC LIMIT 10`, args, ['qty', 'value']),
    q(`SELECT name, stock_qty qty, reorder_level reorder, GREATEST(reorder_level - stock_qty, 0) shortfall, unit
         FROM products WHERE tenant_id = $1 AND deleted_at IS NULL AND COALESCE(type, '') NOT ILIKE 'service%' AND reorder_level > 0 AND stock_qty <= reorder_level
        ORDER BY stock_qty - reorder_level LIMIT 15`, [p.tenant], ['qty', 'reorder', 'shortfall']),
    q(`SELECT name, stock_qty qty, stock_qty * purchase_price value, (selling_price - purchase_price) * stock_qty margin
         FROM products WHERE tenant_id = $1 AND deleted_at IS NULL AND stock_qty > 0 AND COALESCE(type, '') NOT ILIKE 'service%' ORDER BY 3 DESC LIMIT 10`, [p.tenant], ['qty', 'value', 'margin']),
  ])
  const yearly = cur.cogs * (365 / p.days)
  return {
    kpis: {
      stockValue: [stock.cost_value, 0], retailValue: [stock.retail_value, 0], potentialMargin: [stock.retail_value - stock.cost_value, 0],
      skus: [stock.skus, 0], units: [stock.units, 0], outOfStock: [stock.out_of_stock, 0], lowStock: [stock.low_stock, 0],
      qtyIn: [cur.qty_in, prev.qty_in], qtyOut: [cur.qty_out, prev.qty_out], valueIn: [cur.value_in, prev.value_in], valueOut: [cur.value_out, prev.value_out],
      cogs: [cur.cogs, prev.cogs], movements: [cur.movements, prev.movements],
      turnover: [stock.cost_value ? yearly / stock.cost_value : 0, 0],
      daysOfStock: [cur.cogs ? stock.cost_value / (cur.cogs / p.days) : 0, 0],
    },
    series: series(p, tCur, tPrev, ['qty_in', 'qty_out']),
    byType: withShare(byType, 'qty'), topMoving: withShare(topMoving, 'qty'), slowMoving: slow, lowStock: lowList, mostValuable: withShare(valuable, 'value'),
  }
}

// ── Finance (from the ledger) ─────────────────────────────────────────────────
/**
 * Which accounts are what — from the organisation's own chart (type, group and name), never fixed codes:
 * cash & bank (as Accounts → Cash Flow), receivables, payables, output / input GST, cost of sales, and what is
 * current (not fixed assets, not long-term loans).
 */
async function financeAccounts(tenant: number) {
  const coa = await q(`SELECT code, name, type, account_group FROM coa_accounts WHERE tenant_id = $1`, [tenant])
  const bankCodes = (await q(`SELECT coa_code AS code FROM bank_accounts WHERE tenant_id = $1 AND deleted_at IS NULL AND COALESCE(coa_code, '') <> ''`, [tenant]).catch(() => [])).map(r => String(r.code))
  const g = (r: Row) => String(r.account_group ?? ''), n = (r: Row) => String(r.name ?? ''), codes = (f: (r: Row) => boolean) => coa.filter(f).map(r => String(r.code))
  return {
    cash: [...new Set([...codes(r => r.type === 'Asset' && /^(cash.*bank|cash|bank accounts)$/i.test(g(r))), ...bankCodes])],
    receivable: codes(r => r.type === 'Asset' && (/receivable/i.test(g(r)) || /debtor|receivable/i.test(n(r)))),
    payable: codes(r => r.type === 'Liability' && /creditor|accounts payable|trade payable/i.test(n(r))),
    gstOut: codes(r => r.type === 'Liability' && /gst/i.test(n(r)) && !/input/i.test(n(r))),
    gstIn: codes(r => r.type === 'Asset' && /input.*(gst|tax)|gst.*receivable/i.test(n(r))),
    cogs: codes(r => r.type === 'Expense' && (/direct exp|cost of (sales|goods)/i.test(g(r)) || /cogs|cost of goods|purchases/i.test(n(r)))),
    fixed: codes(r => r.type === 'Asset' && /fixed/i.test(g(r))),
    longTerm: codes(r => r.type === 'Liability' && /long|loan/i.test(g(r))),
  }
}

async function finance(p: Period) {
  const acc = await financeAccounts(p.tenant)
  const pl = (from: string, to: string) => one(`
    SELECT COALESCE(SUM(e.credit - e.debit) FILTER (WHERE a.type = 'Income'), 0) income,
           COALESCE(SUM(e.debit - e.credit) FILTER (WHERE a.type = 'Expense'), 0) expense,
           COALESCE(SUM(e.debit - e.credit) FILTER (WHERE a.type = 'Expense' AND a.code = ANY($5)), 0) cogs,
           COALESCE(SUM(e.debit) FILTER (WHERE a.code = ANY($6)), 0) cash_in,
           COALESCE(SUM(e.credit) FILTER (WHERE a.code = ANY($6)), 0) cash_out,
           COALESCE(SUM(e.credit - e.debit) FILTER (WHERE a.code = ANY($7)), 0) gst_out,
           COALESCE(SUM(e.debit - e.credit) FILTER (WHERE a.code = ANY($8)), 0) gst_in
      FROM ledger_entries e JOIN coa_accounts a ON a.tenant_id = e.tenant_id AND a.code = e.coa_code
     WHERE e.tenant_id = $1 AND e.date BETWEEN $2 AND $3 AND ${BR(4, 'e.branch_code')}
       -- money moved between two cash / bank accounts is neither in nor out
       AND NOT (a.code = ANY($6) AND NOT EXISTS (SELECT 1 FROM ledger_entries o WHERE o.tenant_id = e.tenant_id AND o.voucher_no = e.voucher_no AND NOT (o.coa_code = ANY($6))))`,
    [p.tenant, from, to, p.branch, acc.cogs, acc.cash, acc.gstOut, acc.gstIn])
  const trend = (from: string, to: string) => q(`
    SELECT ${bucketSql(p, 'e.date')} k,
           COALESCE(SUM(e.credit - e.debit) FILTER (WHERE a.type = 'Income'), 0) income,
           COALESCE(SUM(e.debit - e.credit) FILTER (WHERE a.type = 'Expense'), 0) expense
      FROM ledger_entries e JOIN coa_accounts a ON a.tenant_id = e.tenant_id AND a.code = e.coa_code
     WHERE e.tenant_id = $1 AND e.date BETWEEN $2 AND $3 AND ${BR(4, 'e.branch_code')} GROUP BY 1`, [p.tenant, from, to, p.branch])
  // Balances at the end of the period: opening balance + all postings up to then
  const balances = await q(`
    SELECT a.code, a.name, a.type,
           COALESCE(a.opening_balance, 0) + COALESCE(SUM(CASE WHEN a.type IN ('Asset', 'Expense') THEN e.debit - e.credit ELSE e.credit - e.debit END), 0) balance
      FROM coa_accounts a LEFT JOIN ledger_entries e ON e.tenant_id = a.tenant_id AND e.coa_code = a.code AND e.date <= $2 AND ${BR(3, 'e.branch_code')}
     WHERE a.tenant_id = $1 GROUP BY a.code, a.name, a.type, a.opening_balance`, [p.tenant, p.to, p.branch], ['balance'])
  const args = [p.tenant, p.from, p.to, p.branch]
  const [cur, prev, tCur, tPrev, incomeBy, expenseBy] = await Promise.all([
    pl(p.from, p.to), pl(p.prevFrom, p.prevTo), trend(p.from, p.to), trend(p.prevFrom, p.prevTo),
    q(`SELECT a.name, SUM(e.credit - e.debit) amount FROM ledger_entries e JOIN coa_accounts a ON a.tenant_id = e.tenant_id AND a.code = e.coa_code
        WHERE e.tenant_id = $1 AND e.date BETWEEN $2 AND $3 AND ${BR(4, 'e.branch_code')} AND a.type = 'Income' GROUP BY 1 HAVING SUM(e.credit - e.debit) <> 0 ORDER BY 2 DESC`, args, ['amount']),
    q(`SELECT a.name, SUM(e.debit - e.credit) amount FROM ledger_entries e JOIN coa_accounts a ON a.tenant_id = e.tenant_id AND a.code = e.coa_code
        WHERE e.tenant_id = $1 AND e.date BETWEEN $2 AND $3 AND ${BR(4, 'e.branch_code')} AND a.type = 'Expense' GROUP BY 1 HAVING SUM(e.debit - e.credit) <> 0 ORDER BY 2 DESC`, args, ['amount']),
  ])
  const sum = (f: (r: Row) => boolean) => balances.filter(f).reduce((s, r) => s + num(r.balance), 0)
  const code = (r: Row) => String(r.code)
  const cash = sum(r => acc.cash.includes(code(r)))
  const receivable = sum(r => acc.receivable.includes(code(r)))
  const payable = sum(r => acc.payable.includes(code(r)))
  const currentAssets = sum(r => r.type === 'Asset' && !acc.fixed.includes(code(r)))
  const currentLiab = sum(r => r.type === 'Liability' && !acc.longTerm.includes(code(r)))
  const assets = sum(r => r.type === 'Asset'), liabilities = sum(r => r.type === 'Liability'), equity = sum(r => r.type === 'Equity')
  const profit = cur.income - cur.expense, prevProfit = prev.income - prev.expense
  // The balance sheet carries all profit made up to its date (not only this period's) — books not yet closed into
  // retained earnings — so assets = liabilities + equity + profit to date
  const profitToDate = sum(r => r.type === 'Income') - sum(r => r.type === 'Expense')
  return {
    kpis: {
      income: [cur.income, prev.income], expense: [cur.expense, prev.expense], netProfit: [profit, prevProfit],
      netMargin: [cur.income ? profit / cur.income : 0, prev.income ? prevProfit / prev.income : 0],
      cogs: [cur.cogs, prev.cogs], grossProfit: [cur.income - cur.cogs, prev.income - prev.cogs],
      grossMargin: [cur.income ? (cur.income - cur.cogs) / cur.income : 0, prev.income ? (prev.income - prev.cogs) / prev.income : 0],
      opex: [cur.expense - cur.cogs, prev.expense - prev.cogs],
      cashIn: [cur.cash_in, prev.cash_in], cashOut: [cur.cash_out, prev.cash_out], netCash: [cur.cash_in - cur.cash_out, prev.cash_in - prev.cash_out],
      cash: [cash, 0], receivable: [receivable, 0], payable: [payable, 0], workingCapital: [currentAssets - currentLiab, 0],
      currentRatio: [currentLiab ? currentAssets / currentLiab : 0, 0],
      gstPayable: [cur.gst_out - cur.gst_in, prev.gst_out - prev.gst_in],
      assets: [assets, 0], liabilities: [liabilities, 0], equity: [equity + profitToDate, 0],
    },
    series: series(p, tCur.map(r => ({ ...r, profit: num(r.income) - num(r.expense) })), tPrev.map(r => ({ ...r, profit: num(r.income) - num(r.expense) })), ['income', 'expense', 'profit']),
    incomeBy: withShare(incomeBy, 'amount'), expenseBy: withShare(expenseBy, 'amount'),
    balanceSheet: ['Asset', 'Liability', 'Equity'].map(t => ({
      type: t, total: r2(sum(r => r.type === t) + (t === 'Equity' ? profitToDate : 0)),
      accounts: [
        ...balances.filter(r => r.type === t && Math.abs(num(r.balance)) >= 0.005).map(r => ({ code: r.code, name: r.name, balance: r.balance })),
        ...(t === 'Equity' && Math.abs(profitToDate) >= 0.005 ? [{ code: 'P&L', name: profitToDate >= 0 ? 'Profit to date' : 'Loss to date', balance: r2(profitToDate) }] : []),
      ],
    })),
  }
}

// ── Customers / Vendors ───────────────────────────────────────────────────────
async function parties(p: Period, kind: 'customers' | 'vendors') {
  const C = kind === 'customers'
  const docs = C ? 'sales_invoices' : 'purchase_invoices', fk = C ? 'customer_id' : 'vendor_id', master = C ? 'customers' : 'vendors'
  const grp = C ? 'cust_group' : 'vendor_group'
  const args = [p.tenant, p.from, p.to, p.branch]
  const stats = (from: string, to: string) => one(`
    SELECT COUNT(DISTINCT ${fk}) active, COALESCE(SUM(grand_total), 0) value, COUNT(*) docs,
           (SELECT COUNT(*) FROM (SELECT ${fk} FROM ${docs} WHERE tenant_id = $1 AND date BETWEEN $2 AND $3 AND ${BR(4)} AND deleted_at IS NULL AND status NOT IN ('Cancelled', 'Draft') AND ${fk} IS NOT NULL GROUP BY 1 HAVING COUNT(*) > 1) r) repeat,
           (SELECT COUNT(*) FROM ${master} WHERE tenant_id = $1 AND created_at::date BETWEEN $2 AND $3 ${C ? 'AND deleted_at IS NULL' : ''}) new_count
      FROM ${docs} WHERE tenant_id = $1 AND date BETWEEN $2 AND $3 AND ${BR(4)} AND deleted_at IS NULL AND status NOT IN ('Cancelled', 'Draft') AND ${fk} IS NOT NULL`,
    [p.tenant, from, to, p.branch])
  const trend = (from: string, to: string) => q(`
    SELECT ${bucketSql(p)} k, COUNT(DISTINCT ${fk}) active, SUM(grand_total) value FROM ${docs}
     WHERE tenant_id = $1 AND date BETWEEN $2 AND $3 AND ${BR(4)} AND deleted_at IS NULL AND status NOT IN ('Cancelled', 'Draft') GROUP BY 1`, [p.tenant, from, to, p.branch])
  const [cur, prev, tCur, tPrev, total, top, byGroup, dormant, overLimit] = await Promise.all([
    stats(p.from, p.to), stats(p.prevFrom, p.prevTo), trend(p.from, p.to), trend(p.prevFrom, p.prevTo),
    one(`SELECT COUNT(*) n FROM ${master} WHERE tenant_id = $1 ${C ? 'AND deleted_at IS NULL' : ''} AND COALESCE(status, 'Active') <> 'Inactive'`, [p.tenant]),
    q(`SELECT m.name, COALESCE(m.${grp}, '') grp, SUM(d.grand_total) value, COUNT(*) docs, MAX(d.date) last_date,
              (SELECT COALESCE(SUM(x.grand_total), 0) FROM ${docs} x WHERE x.tenant_id = m.tenant_id AND x.${fk} = m.id AND x.date <= $3 AND x.deleted_at IS NULL AND x.status NOT IN ('Cancelled', 'Draft', 'Paid')) outstanding
              ${C ? ', m.credit_limit' : ''}
         FROM ${docs} d JOIN ${master} m ON m.id = d.${fk}
        WHERE d.tenant_id = $1 AND d.date BETWEEN $2 AND $3 AND ${BR(4, 'd.branch_code')} AND d.deleted_at IS NULL AND d.status NOT IN ('Cancelled', 'Draft')
        GROUP BY m.id, m.name, m.${grp}, m.tenant_id ${C ? ', m.credit_limit' : ''} ORDER BY 3 DESC LIMIT 15`, args, ['value', 'docs', 'outstanding', 'credit_limit']),
    q(`SELECT COALESCE(NULLIF(m.${grp}, ''), 'Ungrouped') grp, COUNT(DISTINCT m.id) parties, SUM(d.grand_total) value
         FROM ${docs} d JOIN ${master} m ON m.id = d.${fk}
        WHERE d.tenant_id = $1 AND d.date BETWEEN $2 AND $3 AND ${BR(4, 'd.branch_code')} AND d.deleted_at IS NULL AND d.status NOT IN ('Cancelled', 'Draft')
        GROUP BY 1 ORDER BY 3 DESC`, args, ['parties', 'value']),
    // Did business before, nothing in the last 90 days up to the end of the period
    q(`SELECT m.name, MAX(d.date) last_date, SUM(d.grand_total) lifetime
         FROM ${master} m JOIN ${docs} d ON d.${fk} = m.id AND d.deleted_at IS NULL AND d.status NOT IN ('Cancelled', 'Draft') AND d.date <= $3
        WHERE m.tenant_id = $1 AND $2::date IS NOT NULL AND ${BR(4, 'd.branch_code')}
        GROUP BY m.id, m.name HAVING MAX(d.date) < ($3::date - 90) ORDER BY 3 DESC LIMIT 10`, args, ['lifetime']),
    C ? q(`SELECT m.name, m.credit_limit, SUM(d.grand_total) outstanding FROM customers m
             JOIN sales_invoices d ON d.customer_id = m.id AND d.deleted_at IS NULL AND d.status NOT IN ('Cancelled', 'Draft', 'Paid') AND d.date <= $3
            WHERE m.tenant_id = $1 AND m.credit_limit > 0 AND $2::date IS NOT NULL AND ${BR(4, 'd.branch_code')}
            GROUP BY m.id, m.name, m.credit_limit HAVING SUM(d.grand_total) > m.credit_limit ORDER BY 3 DESC`, args, ['credit_limit', 'outstanding'])
      : Promise.resolve([] as Row[]),
  ])
  const topShare = top.slice(0, 5).reduce((s, r) => s + num(r.value), 0)
  return {
    kpis: {
      total: [total.n, 0], active: [cur.active, prev.active], newCount: [cur.new_count, prev.new_count], repeat: [cur.repeat, prev.repeat],
      repeatRate: [cur.active ? cur.repeat / cur.active : 0, prev.active ? prev.repeat / prev.active : 0],
      value: [cur.value, prev.value], docs: [cur.docs, prev.docs],
      perParty: [cur.active ? cur.value / cur.active : 0, prev.active ? prev.value / prev.active : 0],
      top5Share: [cur.value ? topShare / cur.value : 0, 0], dormant: [dormant.length, 0], overLimit: [overLimit.length, 0],
      activeRate: [total.n ? cur.active / total.n : 0, 0],
    },
    series: series(p, tCur, tPrev, ['active', 'value']),
    top: withShare(top, 'value'), byGroup: withShare(byGroup, 'value'), dormant, overLimit,
  }
}

// ── GST ───────────────────────────────────────────────────────────────────────
async function gst(p: Period) {
  const args = [p.tenant, p.from, p.to, p.branch]
  const side = (table: string, from: string, to: string) => one(`
    SELECT COALESCE(SUM(grand_total - total_tax), 0) taxable, COALESCE(SUM(total_tax), 0) tax,
           COALESCE(SUM(total_tax) FILTER (WHERE gst_type = 'igst'), 0) igst,
           COALESCE(SUM(total_tax) FILTER (WHERE COALESCE(gst_type, '') <> 'igst'), 0) cgst_sgst,
           COALESCE(SUM(grand_total - total_tax) FILTER (WHERE tax_mode = 'exempt' OR total_tax = 0), 0) exempt, COUNT(*) docs
      FROM ${table} WHERE tenant_id = $1 AND date BETWEEN $2 AND $3 AND ${BR(4)} AND deleted_at IS NULL AND status NOT IN ('Cancelled', 'Draft')`, [p.tenant, from, to, p.branch])
  const notes = (table: string, from: string, to: string) => one(`
    SELECT COALESCE(SUM(total_tax), 0) tax FROM ${table} WHERE tenant_id = $1 AND date BETWEEN $2 AND $3 AND ${BR(4)} AND deleted_at IS NULL AND status NOT IN ('Cancelled', 'Draft')`, [p.tenant, from, to, p.branch])
  const trend = (from: string, to: string) => q(`
    SELECT k, SUM(out_tax) output, SUM(in_tax) input FROM (
      SELECT ${bucketSql(p)} k, total_tax out_tax, 0 in_tax FROM sales_invoices WHERE tenant_id = $1 AND date BETWEEN $2 AND $3 AND ${BR(4)} AND deleted_at IS NULL AND status NOT IN ('Cancelled', 'Draft')
      UNION ALL
      SELECT ${bucketSql(p)} k, 0, total_tax FROM purchase_invoices WHERE tenant_id = $1 AND date BETWEEN $2 AND $3 AND ${BR(4)} AND deleted_at IS NULL AND status NOT IN ('Cancelled', 'Draft')
    ) t GROUP BY k`, [p.tenant, from, to, p.branch])
  const byRate = (table: string) => q(`
    SELECT COALESCE((it->>'taxPct')::numeric, 0) rate, SUM(${ITEM_TAXABLE}) taxable, SUM(COALESCE((it->>'taxAmount')::numeric, 0)) tax
      FROM ${table} d, jsonb_array_elements(COALESCE(d.items, '[]'::jsonb)) it
     WHERE d.tenant_id = $1 AND d.date BETWEEN $2 AND $3 AND ${BR(4, 'd.branch_code')} AND d.deleted_at IS NULL AND d.status NOT IN ('Cancelled', 'Draft')
     GROUP BY 1 ORDER BY 1`, args, ['rate', 'taxable', 'tax'])
  const [out, prevOut, inn, prevIn, cn, prevCn, dn, prevDn, tCur, tPrev, outRates, inRates, b2b] = await Promise.all([
    side('sales_invoices', p.from, p.to), side('sales_invoices', p.prevFrom, p.prevTo),
    side('purchase_invoices', p.from, p.to), side('purchase_invoices', p.prevFrom, p.prevTo),
    notes('credit_notes', p.from, p.to), notes('credit_notes', p.prevFrom, p.prevTo),
    notes('debit_notes', p.from, p.to), notes('debit_notes', p.prevFrom, p.prevTo),
    trend(p.from, p.to), trend(p.prevFrom, p.prevTo), byRate('sales_invoices'), byRate('purchase_invoices'),
    q(`SELECT CASE WHEN COALESCE(c.gst_no, '') <> '' THEN 'B2B (registered)' ELSE 'B2C (unregistered)' END kind,
              COUNT(*) docs, SUM(s.grand_total - s.total_tax) taxable, SUM(s.total_tax) tax
         FROM sales_invoices s LEFT JOIN customers c ON c.id = s.customer_id
        WHERE s.tenant_id = $1 AND s.date BETWEEN $2 AND $3 AND ${BR(4, 's.branch_code')} AND s.deleted_at IS NULL AND s.status NOT IN ('Cancelled', 'Draft') GROUP BY 1`, args, ['docs', 'taxable', 'tax']),
  ])
  const output = out.tax - cn.tax, prevOutput = prevOut.tax - prevCn.tax
  const input = inn.tax - dn.tax, prevInput = prevIn.tax - prevDn.tax
  const rates = [...new Set([...outRates, ...inRates].map(r => num(r.rate)))].sort((a, b) => a - b)
  return {
    kpis: {
      output: [output, prevOutput], input: [input, prevInput], net: [output - input, prevOutput - prevInput],
      cgst: [out.cgst_sgst / 2, prevOut.cgst_sgst / 2], sgst: [out.cgst_sgst / 2, prevOut.cgst_sgst / 2], igst: [out.igst, prevOut.igst],
      inCgst: [inn.cgst_sgst / 2, 0], inSgst: [inn.cgst_sgst / 2, 0], inIgst: [inn.igst, 0],
      salesTaxable: [out.taxable, prevOut.taxable], purchaseTaxable: [inn.taxable, prevIn.taxable],
      exemptSales: [out.exempt, prevOut.exempt], creditNoteTax: [cn.tax, prevCn.tax], debitNoteTax: [dn.tax, prevDn.tax],
      effectiveRate: [out.taxable ? out.tax / out.taxable : 0, prevOut.taxable ? prevOut.tax / prevOut.taxable : 0],
      itcUtilisation: [output > 0 ? Math.min(1, Math.max(0, input) / output) : 0, prevOutput > 0 ? Math.min(1, Math.max(0, prevInput) / prevOutput) : 0],
    },
    series: series(p, tCur.map(r => ({ ...r, net: num(r.output) - num(r.input) })), tPrev.map(r => ({ ...r, net: num(r.output) - num(r.input) })), ['output', 'input', 'net']),
    byRate: rates.map(rate => {
      const o = outRates.find(r => num(r.rate) === rate), i = inRates.find(r => num(r.rate) === rate)
      return { rate, salesTaxable: num(o?.taxable), outputTax: num(o?.tax), purchaseTaxable: num(i?.taxable), inputTax: num(i?.tax), net: num(o?.tax) - num(i?.tax) }
    }),
    b2b: withShare(b2b, 'taxable'),
  }
}

const REPORTS = { sales, purchases, inventory, finance, customers: (p: Period) => parties(p, 'customers'), vendors: (p: Period) => parties(p, 'vendors'), gst }

router.get('/:report', async (req, res) => {
  const key = String(req.params.report)
  const fn = Object.hasOwn(REPORTS, key) ? REPORTS[key as keyof typeof REPORTS] : undefined
  if (!fn) { res.status(404).json({ error: 'Unknown report' }); return }
  const p = period(req)
  res.json({ period: { from: p.from, to: p.to, prevFrom: p.prevFrom, prevTo: p.prevTo, days: p.days, grain: p.grain, branch: p.branch }, ...(await fn(p)) })
})

export default router
