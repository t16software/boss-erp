/**
 * In-app assistant — answers ERP users' questions about their own organisation's data.
 * READ-ONLY: every tool is a fixed, parameterised SELECT (no free SQL), and a tool is only
 * offered when the user's role has the matching read permission (Admin / Super Admin: all).
 */
import type { Pool, PoolClient } from 'pg'
import { tenantTimeZone, dayIn } from '../tenantTime.js'
import { runAgent, type Msg, type Tool, type ToolHandler } from './claude.js'
import { installed, orgName } from './bot.js'

type Q = Pick<Pool | PoolClient, 'query'>
type J = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
type Def = { tool: Tool; perms: string[]; module?: string; run: (db: Q, t: number, i: J, tz: string) => Promise<unknown> }

const r2 = (n: unknown) => Math.round((Number(n) || 0) * 100) / 100
const lim = (v: unknown, d = 10, max = 50) => Math.max(1, Math.min(max, Math.floor(Number(v) || d)))
const DATE = /^\d{4}-\d{2}-\d{2}$/
/** from / to (YYYY-MM-DD) with a default of this month */
function range(i: J, tz: string) {
  const today = dayIn(new Date(), tz)
  const from = DATE.test(String(i.from)) ? String(i.from) : `${today.slice(0, 8)}01`
  const to = DATE.test(String(i.to)) ? String(i.to) : today
  return { from, to }
}
const rangeProps = { from: { type: 'string', description: 'YYYY-MM-DD (default: first of this month)' }, to: { type: 'string', description: 'YYYY-MM-DD (default: today)' } }
const obj = (properties: J = {}, required: string[] = []) => ({ type: 'object', properties, required })

/** Exported for scripts/ai-selftest.ts */
export const DEFS: Def[] = [
  {
    perms: ['sales:read', 'sf:read'],
    tool: { name: 'sales_summary', description: 'Sales invoices total, tax, count and paid vs unpaid for a date range, with a day-by-day or month-by-month split.', input_schema: obj({ ...rangeProps, groupBy: { type: 'string', enum: ['day', 'month', 'none'] } }) },
    async run(db, t, i, tz) {
      const { from, to } = range(i, tz)
      const { rows: [s] } = await db.query(
        `SELECT COUNT(*)::int AS invoices, COALESCE(SUM(grand_total),0)::float AS total, COALESCE(SUM(total_tax),0)::float AS tax,
                COALESCE(SUM(grand_total) FILTER (WHERE status = 'Paid'),0)::float AS paid, COALESCE(SUM(grand_total) FILTER (WHERE status IN ('Posted','Overdue')),0)::float AS unpaid
           FROM sales_invoices WHERE tenant_id = $1 AND deleted_at IS NULL AND status NOT IN ('Draft','Cancelled') AND date BETWEEN $2 AND $3`, [t, from, to])
      const g = i.groupBy === 'month' ? 'month' : i.groupBy === 'none' ? null : 'day'
      const split = g ? (await db.query(
        `SELECT to_char(date_trunc('${g}', date), '${g === 'month' ? 'YYYY-MM' : 'YYYY-MM-DD'}') AS period, COUNT(*)::int AS invoices, SUM(grand_total)::float AS total
           FROM sales_invoices WHERE tenant_id = $1 AND deleted_at IS NULL AND status NOT IN ('Draft','Cancelled') AND date BETWEEN $2 AND $3 GROUP BY 1 ORDER BY 1 LIMIT 62`, [t, from, to])).rows : []
      return { from, to, ...s, split }
    },
  },
  {
    perms: ['sales:read', 'sf:read'],
    tool: { name: 'list_sales_invoices', description: 'List sales invoices; filter by status (Posted = unpaid, Overdue, Paid, Draft, Cancelled), overdue only, customer name, date range.', input_schema: obj({ ...rangeProps, status: { type: 'string' }, overdueOnly: { type: 'boolean' }, customer: { type: 'string' }, limit: { type: 'number' } }) },
    async run(db, t, i, tz) {
      const today = dayIn(new Date(), tz)
      const hasRange = DATE.test(String(i.from)) || DATE.test(String(i.to))
      const { from, to } = range(i, tz)
      const { rows } = await db.query(
        `SELECT s.sinv_no, s.date, s.due_date, s.status, s.grand_total::float AS total, c.name AS customer
           FROM sales_invoices s LEFT JOIN customers c ON c.id = s.customer_id
          WHERE s.tenant_id = $1 AND s.deleted_at IS NULL
            AND ($2 = '' OR s.status = $2) AND (NOT $3 OR (s.status IN ('Posted','Overdue') AND s.due_date < $4))
            AND ($5 = '' OR c.name ILIKE '%' || $5 || '%') AND (NOT $6 OR s.date BETWEEN $7 AND $8)
          ORDER BY s.date DESC, s.id DESC LIMIT $9`,
        [t, String(i.status ?? ''), !!i.overdueOnly, today, String(i.customer ?? ''), hasRange, from, to, lim(i.limit, 15)])
      return rows.map(r => ({ ...r, date: String(r.date).slice(0, 10), due_date: r.due_date ? String(r.due_date).slice(0, 10) : null }))
    },
  },
  {
    perms: ['sales:read', 'sf:read', 'customer:read'],
    tool: { name: 'receivables', description: 'Money customers owe: unpaid (Posted / Overdue) invoices by customer, with overdue amounts.', input_schema: obj({ limit: { type: 'number' } }) },
    async run(db, t, i, tz) {
      const { rows } = await db.query(
        `SELECT c.name AS customer, COUNT(*)::int AS invoices, SUM(s.grand_total)::float AS due, COALESCE(SUM(s.grand_total) FILTER (WHERE s.due_date < $2),0)::float AS overdue, MIN(s.due_date) AS oldest_due
           FROM sales_invoices s JOIN customers c ON c.id = s.customer_id
          WHERE s.tenant_id = $1 AND s.deleted_at IS NULL AND s.status IN ('Posted','Overdue') GROUP BY c.name ORDER BY due DESC LIMIT $3`, [t, dayIn(new Date(), tz), lim(i.limit, 15)])
      return { total: r2(rows.reduce((s, r) => s + r.due, 0)), customers: rows }
    },
  },
  {
    perms: ['sales:read', 'sf:read'],
    tool: { name: 'top_customers', description: 'Customers ranked by sales in a date range.', input_schema: obj({ ...rangeProps, limit: { type: 'number' } }) },
    async run(db, t, i, tz) {
      const { from, to } = range(i, tz)
      const { rows } = await db.query(
        `SELECT c.name AS customer, COUNT(*)::int AS invoices, SUM(s.grand_total)::float AS sales FROM sales_invoices s JOIN customers c ON c.id = s.customer_id
          WHERE s.tenant_id = $1 AND s.deleted_at IS NULL AND s.status NOT IN ('Draft','Cancelled') AND s.date BETWEEN $2 AND $3 GROUP BY c.name ORDER BY sales DESC LIMIT $4`, [t, from, to, lim(i.limit)])
      return { from, to, customers: rows }
    },
  },
  {
    perms: ['sales:read', 'sf:read', 'product:read'],
    tool: { name: 'top_products', description: 'Products ranked by quantity and value sold in a date range.', input_schema: obj({ ...rangeProps, limit: { type: 'number' } }) },
    async run(db, t, i, tz) {
      const { from, to } = range(i, tz)
      const { rows } = await db.query(
        `SELECT it->>'productName' AS product, SUM((it->>'qty')::numeric)::float AS qty, SUM(COALESCE((it->>'total')::numeric, 0))::float AS value
           FROM sales_invoices s, jsonb_array_elements(s.items) it
          WHERE s.tenant_id = $1 AND s.deleted_at IS NULL AND s.status NOT IN ('Draft','Cancelled') AND s.date BETWEEN $2 AND $3
          GROUP BY 1 ORDER BY value DESC LIMIT $4`, [t, from, to, lim(i.limit)])
      return { from, to, products: rows }
    },
  },
  {
    perms: ['product:read', 'inventory:read'],
    tool: { name: 'stock_status', description: 'Products with stock, reorder level, price; search by name / code, or only those at / below reorder level.', input_schema: obj({ query: { type: 'string' }, lowOnly: { type: 'boolean' }, limit: { type: 'number' } }) },
    async run(db, t, i) {
      const { rows } = await db.query(
        `SELECT code, name, type, unit, stock_qty::float AS stock, reorder_level::float AS reorder_level, selling_price::float AS selling_price, purchase_price::float AS purchase_price
           FROM products WHERE tenant_id = $1 AND deleted_at IS NULL AND status = 'Active' AND type <> 'Service'
            AND ($2 = '' OR name ILIKE '%' || $2 || '%' OR code ILIKE '%' || $2 || '%') AND (NOT $3 OR stock_qty <= reorder_level)
          ORDER BY CASE WHEN $3 THEN stock_qty - reorder_level END, name LIMIT $4`, [t, String(i.query ?? ''), !!i.lowOnly, lim(i.limit, 20)])
      const { rows: [v] } = await db.query(`SELECT COALESCE(SUM(stock_qty * purchase_price),0)::float AS value, COUNT(*) FILTER (WHERE stock_qty <= reorder_level)::int AS low FROM products WHERE tenant_id = $1 AND deleted_at IS NULL AND status = 'Active' AND type <> 'Service'`, [t])
      return { stockValueAtCost: r2(v.value), itemsAtOrBelowReorder: v.low, products: rows }
    },
  },
  {
    perms: ['purchase:read', 'pf:read', 'vendor:read'],
    tool: { name: 'purchases_and_payables', description: 'Purchase invoices total for a date range, and money owed to vendors (unpaid purchase invoices by vendor).', input_schema: obj({ ...rangeProps, limit: { type: 'number' } }) },
    async run(db, t, i, tz) {
      const { from, to } = range(i, tz)
      const { rows: [s] } = await db.query(
        `SELECT COUNT(*)::int AS invoices, COALESCE(SUM(grand_total),0)::float AS total FROM purchase_invoices WHERE tenant_id = $1 AND status NOT IN ('Draft','Cancelled') AND date BETWEEN $2 AND $3`, [t, from, to])
      const { rows: owed } = await db.query(
        `SELECT v.name AS vendor, COUNT(*)::int AS invoices, SUM(p.grand_total)::float AS due, MIN(p.due_date) AS oldest_due FROM purchase_invoices p JOIN vendors v ON v.id = p.vendor_id
          WHERE p.tenant_id = $1 AND p.status IN ('Posted','Overdue') GROUP BY v.name ORDER BY due DESC LIMIT $2`, [t, lim(i.limit)])
      return { from, to, purchases: s, payables: { total: r2(owed.reduce((a, r) => a + r.due, 0)), vendors: owed } }
    },
  },
  {
    perms: ['ledger:read', 'reports:read', 'coa:read'],
    tool: { name: 'cash_and_bank', description: 'Current balances of cash and bank accounts from the ledger.', input_schema: obj() },
    async run(db, t) {
      const { rows } = await db.query(
        `SELECT a.code, a.name, (a.opening_balance + COALESCE(SUM(l.debit - l.credit), 0))::float AS balance
           FROM coa_accounts a LEFT JOIN ledger_entries l ON l.tenant_id = a.tenant_id AND l.coa_code = a.code
          WHERE a.tenant_id = $1 AND a.type = 'Asset' AND a.active AND (a.name ILIKE '%cash%' OR a.name ILIKE '%bank%' OR a.account_group ILIKE '%cash%' OR a.account_group ILIKE '%bank%')
          GROUP BY a.code, a.name, a.opening_balance ORDER BY a.code`, [t])
      return { accounts: rows, total: r2(rows.reduce((s, r) => s + r.balance, 0)) }
    },
  },
  {
    perms: ['ledger:read', 'reports:read'],
    tool: { name: 'profit_and_loss', description: 'Income, expenses and profit from the ledger for a date range (by account).', input_schema: obj(rangeProps) },
    async run(db, t, i, tz) {
      const { from, to } = range(i, tz)
      const { rows } = await db.query(
        `SELECT a.type, a.name, SUM(l.credit - l.debit)::float AS net FROM ledger_entries l JOIN coa_accounts a ON a.tenant_id = l.tenant_id AND a.code = l.coa_code
          WHERE l.tenant_id = $1 AND a.type IN ('Income','Revenue','Expense') AND l.date BETWEEN $2 AND $3 GROUP BY a.type, a.name HAVING SUM(l.credit - l.debit) <> 0 ORDER BY a.type, ABS(SUM(l.credit - l.debit)) DESC`, [t, from, to])
      const income = rows.filter(r => r.type !== 'Expense'), expense = rows.filter(r => r.type === 'Expense').map(r => ({ ...r, net: -r.net }))
      const ti = r2(income.reduce((s, r) => s + r.net, 0)), te = r2(expense.reduce((s, r) => s + r.net, 0))
      return { from, to, income: ti, expenses: te, profit: r2(ti - te), incomeAccounts: income.slice(0, 15), expenseAccounts: expense.slice(0, 15) }
    },
  },
  {
    perms: ['customer:read', 'sales:read'],
    tool: { name: 'find_customer', description: 'Look up customers by name, phone, email or code, with their unpaid balance and last invoice.', input_schema: obj({ query: { type: 'string' } }, ['query']) },
    async run(db, t, i) {
      const { rows } = await db.query(
        `SELECT c.code, c.name, c.phone, c.email, c.cust_group AS "group", c.payment_terms,
                COALESCE((SELECT SUM(grand_total) FROM sales_invoices s WHERE s.customer_id = c.id AND s.deleted_at IS NULL AND s.status IN ('Posted','Overdue')),0)::float AS unpaid,
                (SELECT MAX(date) FROM sales_invoices s WHERE s.customer_id = c.id AND s.deleted_at IS NULL AND s.status <> 'Cancelled') AS last_invoice
           FROM customers c WHERE c.tenant_id = $1 AND c.deleted_at IS NULL
            AND (c.name ILIKE '%' || $2 || '%' OR c.code ILIKE $2 OR c.email ILIKE '%' || $2 || '%' OR regexp_replace(c.phone, '\\D', '', 'g') LIKE '%' || regexp_replace($2, '\\D', '', 'g') || '%' AND length(regexp_replace($2, '\\D', '', 'g')) >= 5)
          ORDER BY c.name LIMIT 10`, [t, String(i.query ?? '').trim()])
      return rows
    },
  },
  {
    perms: ['crm:read'], module: 'crm',
    tool: { name: 'crm_pipeline', description: 'CRM: open deals by stage with value, and new leads by source / status for a date range.', input_schema: obj(rangeProps) },
    async run(db, t, i, tz) {
      const { from, to } = range(i, tz)
      const { rows: deals } = await db.query(`SELECT stage, COUNT(*)::int AS deals, COALESCE(SUM(value),0)::float AS value FROM crm_deals WHERE tenant_id = $1 GROUP BY stage ORDER BY value DESC`, [t])
      const { rows: leads } = await db.query(`SELECT source, status, COUNT(*)::int AS leads FROM crm_leads WHERE tenant_id = $1 AND created_at::date BETWEEN $2 AND $3 GROUP BY source, status ORDER BY leads DESC LIMIT 30`, [t, from, to])
      return { from, to, dealsByStage: deals, newLeads: leads }
    },
  },
  {
    perms: ['ecommerce:read'], module: 'ecommerce',
    tool: { name: 'online_orders', description: 'E-commerce: orders per store channel and status for a date range, and orders needing attention.', input_schema: obj(rangeProps) },
    async run(db, t, i, tz) {
      const { from, to } = range(i, tz)
      const { rows } = await db.query(
        `SELECT c.name AS channel, o.status, COUNT(*)::int AS orders, SUM(o.total)::float AS value FROM ecom_orders o JOIN ecom_channels c ON c.id = o.channel_id
          WHERE o.tenant_id = $1 AND (o.order_date AT TIME ZONE $4)::date BETWEEN $2 AND $3 GROUP BY c.name, o.status ORDER BY c.name`, [t, from, to, tz])
      return { from, to, byChannelAndStatus: rows }
    },
  },
  {
    perms: ['travel:read'], module: 'travel',
    tool: { name: 'travel_bookings', description: 'Tours & Travel: cab and tour bookings by status for a date range, and upcoming ones.', input_schema: obj(rangeProps) },
    async run(db, t, i, tz) {
      const { from, to } = range(i, tz)
      const { rows: cab } = await db.query(`SELECT status, COUNT(*)::int AS bookings, COALESCE(SUM(COALESCE(final_total, estimated_total)),0)::float AS value FROM travel_bookings WHERE tenant_id = $1 AND (start_at AT TIME ZONE $4)::date BETWEEN $2 AND $3 GROUP BY status`, [t, from, to, tz])
      const { rows: tour } = await db.query(`SELECT status, COUNT(*)::int AS bookings, COALESCE(SUM(total),0)::float AS value FROM travel_package_bookings WHERE tenant_id = $1 AND travel_date BETWEEN $2 AND $3 GROUP BY status`, [t, from, to])
      const { rows: next } = await db.query(`SELECT booking_no, customer_name, pickup, dropoff, start_at, status FROM travel_bookings WHERE tenant_id = $1 AND start_at >= NOW() AND status IN ('Confirmed','Assigned','Enquiry') ORDER BY start_at LIMIT 10`, [t])
      return { from, to, cabBookings: cab, tourBookings: tour, upcomingCabs: next }
    },
  },
  {
    perms: ['vehicle:read'], module: 'vehicle',
    tool: { name: 'fleet_status', description: 'Fleet: vehicles by status, trips running now, overdue maintenance and open alerts.', input_schema: obj() },
    async run(db, t) {
      const { rows: v } = await db.query(`SELECT status, COUNT(*)::int AS vehicles FROM fleet_vehicles WHERE tenant_id = $1 GROUP BY status`, [t])
      const { rows: trips } = await db.query(`SELECT t.trip_no, v.reg_no, d.name AS driver, t.pickup, t.dropoff, t.started_at FROM fleet_trips t LEFT JOIN fleet_vehicles v ON v.id = t.vehicle_id LEFT JOIN fleet_drivers d ON d.id = t.driver_id WHERE t.tenant_id = $1 AND t.status = 'Started' LIMIT 20`, [t])
      const { rows: [a] } = await db.query(`SELECT COUNT(*)::int AS n FROM fleet_alerts WHERE tenant_id = $1 AND acknowledged_at IS NULL`, [t]).catch(() => ({ rows: [{ n: 0 }] }))
      return { vehiclesByStatus: v, runningTrips: trips, openAlerts: a.n }
    },
  },
]

/** The user's permissions: Admin / Super Admin → everything; else the role's stored permissions */
export async function userPermissions(db: Q, tenantId: number, role: string): Promise<Set<string> | 'all'> {
  if (role === 'Super Admin' || role === 'Admin') return 'all'
  const { rows } = await db.query('SELECT permissions FROM roles WHERE tenant_id = $1 AND name = $2', [tenantId, role])
  return new Set<string>(rows[0]?.permissions ?? [])
}

const GUIDE = `BOSS Cloud — where things are (sidebar):
Dashboard · Sales (quotations, sales orders, deliveries, invoices, credit notes, receipts) · Customers · POS · CRM (leads, deals, capture) ·
Purchases (orders, goods receipts, purchase invoices, debit notes, payments) · Vendors · Products · Inventory (stock, movements, adjustments, transfers) · Warehouse ·
Accounts (chart of accounts, ledgers, journals, accounting vouchers) · Documents · GST (returns, reports) · Reports · Settings / Business Control (company, branches, users, roles, email, branding) ·
Extensions Marketplace (Fleet, Tours & Travel, E-Commerce, AI Chatbot …). Invoice statuses: Draft → Posted (unpaid) → Paid; Overdue when past due; Cancelled reverses stock and ledger.`

export async function assistantReply(db: Q, tenantId: number, user: { name: string; role: string }, messages: Msg[]) {
  const perms = await userPermissions(db, tenantId, user.role)
  const tz = await tenantTimeZone(db, tenantId)
  const defs: Def[] = []
  for (const d of DEFS) {
    if (perms !== 'all' && !d.perms.some(p => perms.has(p))) continue
    if (d.module && !(await installed(db, tenantId, d.module))) continue
    defs.push(d)
  }
  const handlers: Record<string, ToolHandler> = Object.fromEntries(defs.map(d => [d.tool.name, (i: J) => d.run(db, tenantId, i, tz)]))
  const system = `You are the BOSS Cloud assistant for ${await orgName(db, tenantId)}. You help ${user.name} (role: ${user.role}). Today is ${dayIn(new Date(), tz)} (${tz}).
- Answer questions about the organisation's data with the tools; always use a tool rather than guessing numbers. Amounts are ₹ (INR); format like ₹1,23,456.00.
- You are read-only: you cannot create, change or delete anything. For changes, tell the user which screen to use.
- If a question needs data you have no tool for (or no permission for), say so plainly.
- Be concise: a short answer first, then a small table or bullet list when useful. Mention the date range you used.
${GUIDE}`
  return runAgent({ system, messages, tools: defs.map(d => d.tool), handlers, maxTokens: 1500, maxSteps: 6 })
}
