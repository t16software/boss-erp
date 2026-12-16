/**
 * Number series — how every auto-numbered record is numbered (Business Control → Number Series).
 * Per organisation in system_config.number_series: { <key>: { prefix, digits, start } }.
 *
 *   prefix   text before the number; may hold {FY} (25-26), {YYYY} (2025), {YY} (25), {MM} (04)
 *   digits   the number is padded to this many digits (0001)
 *   start    the first number to use (numbering never goes back below what is already used)
 *
 * Each series counts on from the highest number already used with the same prefix, so a
 * prefix with {FY} / {YYYY} starts again at the start number every year. A series that was never
 * configured keeps the app's original format (SINV-0001, C001 …).
 */
import type { PoolClient } from 'pg'
import { withAllBranches } from '../db.js'

type Q = Pick<PoolClient, 'query'>

/** modules: the series is offered when any of these modules is on for the organisation ([] = always) */
export type SeriesDef = { key: string; label: string; group: string; table: string; column: string; prefix: string; digits: number; modules: string[] }
export type SeriesConfig = { prefix?: string; digits?: number; start?: number }

export const SERIES: SeriesDef[] = [
  { key: 'proposal',        label: 'Proposal / Quotation', group: 'Sales',       table: 'proposals',               column: 'prop_no',    prefix: 'SP-',   digits: 4, modules: ['sales'] },
  { key: 'proforma',        label: 'Proforma invoice',     group: 'Sales',       table: 'proforma_invoices',       column: 'pi_no',      prefix: 'PI-',   digits: 4, modules: ['sales'] },
  { key: 'packingList',     label: 'Packing list',         group: 'Sales',       table: 'packing_lists',           column: 'pl_no',      prefix: 'PL-',   digits: 4, modules: ['sales'] },
  { key: 'delivery',        label: 'Delivery challan',     group: 'Sales',       table: 'delivery_vouchers',       column: 'dv_no',      prefix: 'DC-',   digits: 4, modules: ['sales'] },
  { key: 'salesInvoice',    label: 'Sales invoice',        group: 'Sales',       table: 'sales_invoices',          column: 'sinv_no',    prefix: 'SINV-', digits: 4, modules: ['sales'] },
  { key: 'creditNote',      label: 'Credit note',          group: 'Sales',       table: 'credit_notes',            column: 'cn_no',      prefix: 'CN-',   digits: 4, modules: ['sales'] },
  { key: 'posBill',         label: 'POS bill',             group: 'Sales',       table: 'pos_orders',              column: 'order_no',   prefix: 'POS-',  digits: 4, modules: ['pos'] },
  { key: 'purchaseRequest', label: 'Purchase request',     group: 'Purchases',   table: 'purchase_requests',       column: 'pr_no',      prefix: 'PR-',   digits: 4, modules: ['purchases'] },
  { key: 'rfq',             label: 'Request for quotation', group: 'Purchases',  table: 'purchase_quotations',     column: 'pq_no',      prefix: 'RFQ-',  digits: 4, modules: ['purchases'] },
  { key: 'purchaseOrder',   label: 'Purchase order',       group: 'Purchases',   table: 'purchase_flow_orders',    column: 'pf_po_no',   prefix: 'PO-',   digits: 4, modules: ['purchases'] },
  { key: 'grn',             label: 'Goods received note',  group: 'Purchases',   table: 'grns',                    column: 'grn_no',     prefix: 'GRN-',  digits: 4, modules: ['purchases'] },
  { key: 'purchaseInvoice', label: 'Purchase invoice',     group: 'Purchases',   table: 'purchase_invoices',       column: 'pinv_no',    prefix: 'PINV-', digits: 4, modules: ['purchases'] },
  { key: 'debitNote',       label: 'Debit note',           group: 'Purchases',   table: 'debit_notes',             column: 'dn_no',      prefix: 'DN-',   digits: 4, modules: ['purchases'] },
  { key: 'customer',        label: 'Customer code',        group: 'Masters',     table: 'customers',               column: 'code',       prefix: 'C',     digits: 3, modules: ['customers'] },
  { key: 'employee',        label: 'Employee code',        group: 'Masters',     table: 'employees',               column: 'emp_code',   prefix: 'EMP-',  digits: 4, modules: ['hrm'] },
  { key: 'asset',           label: 'Asset code',           group: 'Masters',     table: 'assets',                  column: 'asset_code', prefix: 'AST',   digits: 4, modules: ['assets'] },
  { key: 'stockAdjustment', label: 'Stock adjustment',     group: 'Inventory & production', table: 'stock_adjustments', column: 'adj_no', prefix: 'ADJ-', digits: 5, modules: ['inventory'] },
  { key: 'bom',             label: 'Bill of materials',    group: 'Inventory & production', table: 'boms',        column: 'bom_no',     prefix: 'BOM-',  digits: 4, modules: ['mrp'] },
  { key: 'workOrder',       label: 'Work order',           group: 'Inventory & production', table: 'work_orders', column: 'wo_no',      prefix: 'WO-',   digits: 4, modules: ['mrp'] },
  { key: 'letter',          label: 'Letter reference',     group: 'Other',       table: 'letters',                 column: 'ref_no',     prefix: 'LTR-',  digits: 4, modules: [] },
  { key: 'fleetTrip',       label: 'Fleet trip',           group: 'Other',       table: 'fleet_trips',             column: 'trip_no',    prefix: 'TRP-',  digits: 4, modules: ['vehicle', 'travel'] },
  { key: 'travelBooking',   label: 'Travel booking',       group: 'Other',       table: 'travel_bookings',         column: 'booking_no', prefix: 'BK-',   digits: 4, modules: ['travel'] },
  { key: 'tourBooking',     label: 'Tour package booking', group: 'Other',       table: 'travel_package_bookings', column: 'booking_no', prefix: 'TB-',   digits: 4, modules: ['travel'] },
  { key: 'busTicket',       label: 'Bus ticket',           group: 'Other',       table: 'travel_seat_bookings',    column: 'ticket_no',  prefix: 'TKT-',  digits: 4, modules: ['travel'] },
]
const byKey = new Map(SERIES.map(s => [s.key, s]))
const byColumn = new Map(SERIES.map(s => [`${s.table}.${s.column}`, s]))
export const seriesByKey = (key: string) => byKey.get(key)
export const seriesFor = (table: string, column: string) => byColumn.get(`${table}.${column}`)

export const PREFIX_RE = /^(?:[A-Za-z0-9/._-]|\{(?:FY|YYYY|YY|MM)\}){0,24}$/

/** Year / month / financial year in the organisation's time zone (India: FY from April) */
function dateParts(timeZone: string, d = new Date()) {
  let y: number, m: number
  try {
    const p = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit' }).formatToParts(d)
    y = Number(p.find(x => x.type === 'year')?.value); m = Number(p.find(x => x.type === 'month')?.value)
  } catch { y = d.getFullYear(); m = d.getMonth() + 1 }
  const fy = m >= 4 ? y : y - 1
  return { y, m, fy }
}

/** The prefix with its date parts filled in */
export function renderPrefix(template: string, timeZone = 'Asia/Kolkata', d = new Date()): string {
  const { y, m, fy } = dateParts(timeZone, d)
  return template
    .replace(/\{FY\}/g, `${String(fy).slice(-2)}-${String(fy + 1).slice(-2)}`)
    .replace(/\{YYYY\}/g, String(y))
    .replace(/\{YY\}/g, String(y).slice(-2))
    .replace(/\{MM\}/g, String(m).padStart(2, '0'))
}

/** The series as the organisation set it (prefix / digits / start), over the original format */
export function effectiveSeries(def: SeriesDef, cfg: SeriesConfig | undefined) {
  return {
    prefix: typeof cfg?.prefix === 'string' && PREFIX_RE.test(cfg.prefix) ? cfg.prefix : def.prefix,
    digits: Number.isInteger(cfg?.digits) && cfg!.digits! >= 1 && cfg!.digits! <= 10 ? cfg!.digits! : def.digits,
    start: Number.isInteger(cfg?.start) && cfg!.start! >= 1 ? cfg!.start! : 1,
  }
}

async function seriesSettings(c: Q, tenantId: number): Promise<{ series: Record<string, SeriesConfig>; timezone: string }> {
  const { rows: [r] } = await c.query('SELECT number_series, timezone FROM system_config WHERE tenant_id = $1', [tenantId])
  return { series: (r?.number_series ?? {}) as Record<string, SeriesConfig>, timezone: String(r?.timezone || 'Asia/Kolkata') }
}

/** The prefix a new record of this series gets today */
export async function currentPrefix(c: Q, def: SeriesDef, tenantId: number): Promise<string> {
  const s = await seriesSettings(c, tenantId)
  return renderPrefix(effectiveSeries(def, s.series[def.key]).prefix, s.timezone)
}

/**
 * The next number of a series: one past the highest already used with today's prefix (in any
 * branch, deleted records too), and never below the start number. Callers that save the number
 * hold the series lock (nextDocNo) so two saves can't get the same one.
 */
export async function nextSeriesNo(c: Q, def: SeriesDef, tenantId: number): Promise<string> {
  const s = await seriesSettings(c, tenantId)
  const eff = effectiveSeries(def, s.series[def.key])
  const prefix = renderPrefix(eff.prefix, s.timezone)
  const { rows: [r] } = await withAllBranches(c, () => c.query<{ max: string }>(
    // $3 / $4 are positions — cast, or Postgres reads "substring(x FROM $3)" as a regex pattern
    `SELECT COALESCE(MAX(substring(${def.column} FROM $3::int)::bigint), 0) AS max
       FROM ${def.table}
      WHERE tenant_id = $1 AND left(${def.column}, $4::int) = $2 AND substring(${def.column} FROM $3::int) ~ '^[0-9]{1,15}$'`,
    [tenantId, prefix, prefix.length + 1, prefix.length]))
  const n = Math.max(Number(r.max) + 1, eff.start)
  return `${prefix}${String(n).padStart(eff.digits, '0')}`
}

/** Does a code look like one this series hands out (its prefix today + digits)? */
export async function isSeriesStyle(c: Q, def: SeriesDef, tenantId: number, code: string): Promise<boolean> {
  const prefix = await currentPrefix(c, def, tenantId)
  return code.startsWith(prefix) && /^[0-9]+$/.test(code.slice(prefix.length))
}
